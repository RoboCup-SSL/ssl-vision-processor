// Package config owns vision.yml: the single host-owned file holding the
// field template, shared and per-camera ssl-vision-processor settings, and
// explicitly locked camera calibrations. See Store for the live working copy
// and its relationship to the file on disk.
package config

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/geometry"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/vision"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gopkg.in/yaml.v3"
)

// Version is the vision.yml format version this package writes. It also
// reads version 1, whose camera.exposure was in config.yml's units rather
// than µs.
const Version = 2

const fileHeader = `# SSL Vision Processor GUI configuration. Edit freely: the GUI watches this file
# and asks before applying or overwriting changes made here. Comments are not
# preserved when the GUI saves.
`

// Document is one vision.yml.
type Document struct {
	Version int `yaml:"version" json:"version"`
	// FirstRun marks a config the host created that nobody has saved yet: the
	// host publishes nothing until a person has confirmed the field by saving.
	// The host owns it; an edit can't change it, and the first save removes it.
	FirstRun           bool                         `yaml:"first_run,omitempty" json:"firstRun,omitempty"`
	Field              geometry.FieldConfig         `yaml:"field" json:"field"`
	OptionalFieldLines geometry.OptionalLinesConfig `yaml:"optional_field_lines" json:"optionalFieldLines"`
	// Models is SSL_GeometryModels in protojson (proto field names).
	Models map[string]any `yaml:"models,omitempty" json:"models,omitempty"`
	// Defaults uses ssl-vision-processor's own config.yml layout (camera:,
	// geometry:, color:, thresholds:, ...) and applies to every camera.
	Defaults Settings `yaml:"defaults,omitempty" json:"defaults,omitempty"`
	Layout   *Layout  `yaml:"layout,omitempty" json:"layout,omitempty"`
	// Teams overrides robot heights by team. Shown in the GUI only for now:
	// ssl-vision-processor still looks heights up in bot_heights_file by game
	// controller team name.
	Teams *Teams `yaml:"teams,omitempty" json:"teams,omitempty"`
	// CompetitionField is a match setup, with a game controller, rather than
	// casual lab use. The GUI keys height choices by team and raises missing
	// setup to errors; ssl-vision-processor doesn't read it.
	CompetitionField bool     `yaml:"competition_field,omitempty" json:"competitionField,omitempty"`
	Cameras          []Camera `yaml:"cameras" json:"cameras"`
	// Tracker is the autoref tracker group. The GUI host listens on it for
	// the Live Field page; no ssl-vision-processor reads it.
	Tracker *Tracker `yaml:"tracker,omitempty" json:"tracker,omitempty"`
	// Host is settings for this GUI host alone; no ssl-vision-processor reads it.
	Host *Host `yaml:"host,omitempty" json:"host,omitempty"`
}

// Settings is ssl-vision-processor's config.yml layout: blocks (camera,
// thresholds, color, ...) of keys, as GET /api/schema describes them.
type Settings map[string]any

// Layout is how the field is split between cameras.
type Layout struct {
	// CameraCount is the number of regions the field is split into
	// (ssl-vision-processor's geometry.camera_amount). It can exceed the number of
	// cameras, leaving some regions uncovered.
	CameraCount int `yaml:"camera_count" json:"cameraCount"`
	// HalfField marks a physical field that's half of the one described:
	// the field is entered as the full field it's half of, and its cameras
	// cover half the regions. Only the GUI reads it; ssl-vision-processor only
	// ever sees the regions.
	HalfField bool `yaml:"half_field,omitempty" json:"halfField,omitempty"`
}

// HalfField reports whether the physical field is half of the described one.
func (d Document) HalfField() bool {
	return d.Layout != nil && d.Layout.HalfField
}

// Teams overrides robot heights by team. Keyed by the game controller's
// team name, as ssl-vision-processor's height table is, so an override follows
// its team through a color switch (the game controller swaps the whole team
// record, name included, between colors).
type Teams struct {
	Overrides map[string]TeamOverride `yaml:"overrides,omitempty" json:"overrides,omitempty"`
	// ByColor is each color's height off a competition field, where there's
	// usually no game controller to name the teams.
	ByColor *ColorOverrides `yaml:"by_color,omitempty" json:"byColor,omitempty"`
}

// ColorOverrides is a height choice per color.
type ColorOverrides struct {
	Yellow *TeamOverride `yaml:"yellow,omitempty" json:"yellow,omitempty"`
	Blue   *TeamOverride `yaml:"blue,omitempty" json:"blue,omitempty"`
}

// TeamOverride is a team's robot height when it isn't (rightly) in the
// height table: another table entry's (Name), or a custom Height. Neither
// set means a custom height not entered yet.
type TeamOverride struct {
	Name   string   `yaml:"name,omitempty" json:"name,omitempty"`
	Height *float64 `yaml:"height,omitempty" json:"height,omitempty"`
}

// maxRobotHeight bounds a custom height. The rules cap robots at 150 mm
// (Division A) and 180 mm (Division B); this only catches typos.
const maxRobotHeight = 500

func (t TeamOverride) validate(prefix string) error {
	var errs error

	if t.Name != "" && t.Height != nil {
		errs = errors.Join(errs, fmt.Errorf("%s: set name or height, not both", prefix))
	}

	if t.Height != nil && (*t.Height <= 0 || *t.Height > maxRobotHeight) {
		errs = errors.Join(errs, fmt.Errorf("%s.height: want 0-%d mm, got %g", prefix, maxRobotHeight, *t.Height))
	}

	return errs
}

// CameraCounts are the supported Layout.CameraCount values. ssl-vision-processor
// accepts any power of 2; the GUI supports up to 4 for now.
var CameraCounts = []int{1, 2, 4}

// CameraCount is the number of regions the field is split into: Layout's
// value, or else the number of cameras rounded up to a power of 2.
func (d Document) CameraCount() int {
	if d.Layout != nil && d.Layout.CameraCount > 0 {
		return d.Layout.CameraCount
	}

	n := 1
	for n < len(d.Cameras) {
		n *= 2
	}

	return n
}

// Host is settings that only mean something on the machine running the GUI
// host, such as its network interface names.
type Host struct {
	Interfaces *Interfaces `yaml:"interfaces,omitempty" json:"interfaces,omitempty"`
}

// Interfaces chooses which network interfaces the host's sockets use.
type Interfaces struct {
	// Auto (the default when unset) lets the host pick. Skip is then kept
	// only so switching back to manual restores it.
	Auto *bool `yaml:"auto,omitempty" json:"auto,omitempty"`
	// Skip names interfaces not to use when choosing manually.
	Skip []string `yaml:"skip,omitempty" json:"skip,omitempty"`
}

// InterfaceSelection is whether the host picks interfaces itself, and which
// ones to skip when it doesn't.
func (d Document) InterfaceSelection() (auto bool, skip []string) {
	if d.Host == nil || d.Host.Interfaces == nil {
		return true, nil
	}

	i := d.Host.Interfaces

	return i.Auto == nil || *i.Auto, i.Skip
}

// Camera is one ssl-vision-processor instance, keyed by camera_id (its position
// on the field), not by which machine runs it.
type Camera struct {
	CameraID int    `yaml:"camera_id" json:"cameraId"`
	Instance string `yaml:"instance,omitempty" json:"instance,omitempty"`
	// ConfigPath is a host-local config.yml, a file name in the config folder,
	// to regenerate from this document
	// for an ssl-vision-processor on the same machine. Empty for remote instances.
	ConfigPath string `yaml:"config_path,omitempty" json:"configPath,omitempty"`
	// Config overrides Defaults, same config.yml layout, deep-merged.
	Config      Settings     `yaml:"config,omitempty" json:"config,omitempty"`
	Seed        *Seed        `yaml:"seed,omitempty" json:"seed,omitempty"`
	Calibration *Calibration `yaml:"calibration,omitempty" json:"calibration,omitempty"`
	// Display is how the GUI shows this camera's video. Never rendered.
	Display *Display `yaml:"display,omitempty" json:"display,omitempty"`
}

// Display orients a camera's video in the GUI to match the field, since a
// camera can be mounted at any angle.
type Display struct {
	Rotate int  `yaml:"rotate,omitempty" json:"rotate,omitempty" enum:"0,90,180,270"` // degrees clockwise: 0, 90, 180, 270
	Mirror bool `yaml:"mirror,omitempty" json:"mirror,omitempty"`
}

// Slot is a camera's place in the layout: its camera_id out of the camera
// count, which together decide the region it covers.
type Slot struct {
	CameraID    int `yaml:"camera_id" json:"cameraId"`
	CameraCount int `yaml:"camera_count" json:"cameraCount"`
}

// Seed is the human-picked calibration starting point: the four field line
// corners in image pixels, and the image resolution they were picked at.
// Resolution [0, 0] means unknown (e.g. imported from a legacy config.yml).
type Seed struct {
	Resolution  [2]int   `yaml:"resolution,flow" json:"resolution"`
	LineCorners [][2]int `yaml:"line_corners,flow" json:"lineCorners"`
	// GoalSideMarker records which corner-picker marker (1-4) was chosen as
	// the goal-side corner. ssl-vision-processor never reads it.
	GoalSideMarker int `yaml:"goal_side_marker,omitempty" json:"goalSideMarker,omitempty"`
	// Slot is the slot the corners were picked for. Moving the camera to
	// another slot makes them stale. Nil for corners saved before slots were
	// recorded.
	Slot *Slot `yaml:"slot,omitempty" json:"slot,omitempty"`
}

// Calibration is a locked SSL_GeometryCameraCalibration, published in place
// of whatever the camera's ssl-vision-processor last sent.
type Calibration struct {
	LockedAt time.Time `yaml:"locked_at" json:"lockedAt"`
	// FieldHash identifies the field dimensions the calibration was solved
	// against; a mismatch means the field changed since locking.
	FieldHash string `yaml:"field_hash" json:"fieldHash"`
	// Camera is SSL_GeometryCameraCalibration in protojson (proto field names).
	Camera map[string]any `yaml:"camera" json:"camera"`
}

// ValidationError marks a document rejected for its content -- the caller's
// mistake, not ours. Callers use errors.As to answer 400 instead of 500.
type ValidationError struct{ err error }

func (v *ValidationError) Error() string { return v.err.Error() }
func (v *ValidationError) Unwrap() error { return v.err }

// IsValidation reports whether err is a content problem in either this
// package's or internal/geometry's sense.
func IsValidation(err error) bool {
	var ours *ValidationError
	var theirs *geometry.ValidationError

	return errors.As(err, &ours) || errors.As(err, &theirs)
}

// Parse decodes and validates a vision.yml. Unknown keys are rejected so a
// typo in a hand edit is reported rather than silently ignored.
func Parse(data []byte) (Document, error) {
	doc, err := decode(data)
	if err != nil {
		return Document{}, err
	}

	return doc, doc.Validate()
}

func decode(data []byte) (Document, error) {
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true)

	var doc Document
	if err := decoder.Decode(&doc); err != nil {
		return Document{}, &ValidationError{fmt.Errorf("parse: %w", err)}
	}

	doc.normalize()

	if doc.Version == 1 {
		doc.migrateV1()
		doc.normalize()
	}

	return doc, nil
}

// Marshal encodes doc as vision.yml, header comment included.
func Marshal(doc Document) ([]byte, error) {
	var buf bytes.Buffer
	buf.WriteString(fileHeader)

	encoder := yaml.NewEncoder(&buf)
	encoder.SetIndent(2)

	if err := encoder.Encode(doc); err != nil {
		return nil, err
	}

	if err := encoder.Close(); err != nil {
		return nil, err
	}

	return buf.Bytes(), nil
}

// Validate reports every problem at once, wrapped in a *ValidationError.
func (d Document) Validate() error {
	var errs error

	add := func(err error) { errs = errors.Join(errs, err) }
	addIn := func(prefix string, err error) { add(prefixed(prefix, err)) }

	if d.Version != Version {
		add(fmt.Errorf("version: want %d, got %d", Version, d.Version))
	}

	if err := d.Field.Validate(); err != nil {
		addIn("field", err)
	}

	if _, err := d.ModelsProto(); err != nil {
		add(err)
	}

	add(d.validateFileNames())

	n, err := d.Network()
	if err == nil {
		err = n.Validate()
	}

	if err != nil {
		addIn("defaults", err)
		add(d.validateTracker(nil))
	} else {
		add(d.validateTracker(&n))
	}

	if d.Teams != nil {
		for name, o := range d.Teams.Overrides {
			if name == "" {
				add(errors.New("teams.overrides: a team name can't be empty"))
			}

			add(o.validate(fmt.Sprintf("teams.overrides[%q]", name)))
		}

		if c := d.Teams.ByColor; c != nil {
			if c.Yellow != nil {
				add(c.Yellow.validate("teams.by_color.yellow"))
			}

			if c.Blue != nil {
				add(c.Blue.validate("teams.by_color.blue"))
			}
		}
	}

	count := d.CameraCount()
	if !slices.Contains(CameraCounts, count) {
		add(fmt.Errorf("layout.camera_count: want one of %v, got %d", CameraCounts, count))
	}

	if d.HalfField() && count < 2 {
		add(fmt.Errorf("layout.half_field: a half field is at least 2 regions of the full one, got camera_count %d", count))
	}

	seen := map[int]bool{}
	devices := map[string]int{}

	for _, c := range d.Cameras {
		prefix := fmt.Sprintf("cameras[%d]", c.CameraID)

		if c.CameraID < 0 {
			add(fmt.Errorf("%s.camera_id: must not be negative", prefix))
		}

		if c.CameraID >= count {
			add(fmt.Errorf("%s.camera_id: must be below layout.camera_count (%d)", prefix, count))
		}

		if device := deviceKey(c.Instance, d.Effective(c)["camera"]); device != "" {
			if other, ok := devices[device]; ok {
				add(fmt.Errorf("%s: same host and camera device as cameras[%d]", prefix, other))
			} else {
				devices[device] = c.CameraID
			}
		}

		if c.Display != nil && !slices.Contains([]int{0, 90, 180, 270}, c.Display.Rotate) {
			add(fmt.Errorf("%s.display.rotate: want 0, 90, 180 or 270, got %d", prefix, c.Display.Rotate))
		}

		if seen[c.CameraID] {
			add(fmt.Errorf("%s.camera_id: duplicate", prefix))
		}

		seen[c.CameraID] = true

		if c.Seed != nil {
			add(c.Seed.validate(prefix + ".seed"))
		}

		if c.Calibration != nil {
			p, err := c.Calibration.Proto()
			switch {
			case err != nil:
				addIn(prefix+".calibration", err)
			case int(p.GetCameraId()) != c.CameraID:
				add(fmt.Errorf("%s.calibration.camera.camera_id: want %d, got %d", prefix, c.CameraID, p.GetCameraId()))
			}
		}

		// The shared block is checked above; only a camera's own override can
		// add a new problem here.
		if c.Config["network"] != nil {
			if n, err := networkFromBlock(d.Effective(c)["network"]); err != nil {
				addIn(prefix, err)
			} else if err := n.Validate(); err != nil {
				addIn(prefix, err)
			}
		}

		if err := validateCamera(d.Effective(c)["camera"]); err != nil {
			addIn(prefix, err)
		}

		if err := validateSettings(d.Effective(c)); err != nil {
			addIn(prefix, err)
		}

		color, err := colorFromBlock(d.Effective(c)["color"])
		if err != nil {
			addIn(prefix, err)
		} else if err := color.Validate(); err != nil {
			addIn(prefix, err)
		}
	}

	if errs != nil {
		return &ValidationError{errs}
	}

	return nil
}

// prefixed puts prefix on every line of err, not just the first as
// fmt.Errorf("%s: %w") would on a joined error, so each line names its own
// key. Nil stays nil.
func prefixed(prefix string, err error) error {
	if err == nil {
		return nil
	}

	lines := strings.Split(err.Error(), "\n")
	errs := make([]error, len(lines))

	for i, line := range lines {
		errs[i] = errors.New(prefix + ": " + line)
	}

	return errors.Join(errs...)
}

// Issues is err split into its separate problems, one per line, as Validate
// reports them.
func Issues(err error) []string {
	return strings.Split(err.Error(), "\n")
}

func (s Seed) validate(prefix string) error {
	var errs error

	if s.Resolution[0] < 0 || s.Resolution[1] < 0 {
		errs = errors.Join(errs, fmt.Errorf("%s.resolution: must not be negative", prefix))
	}

	if (s.Resolution[0] == 0) != (s.Resolution[1] == 0) {
		errs = errors.Join(errs, fmt.Errorf("%s.resolution: set both width and height, or neither", prefix))
	}

	if n := len(s.LineCorners); n != 0 && n != 4 {
		errs = errors.Join(errs, fmt.Errorf("%s.line_corners: want 0 or 4 corners, got %d", prefix, n))
	}

	if s.GoalSideMarker < 0 || s.GoalSideMarker > 4 {
		errs = errors.Join(errs, fmt.Errorf("%s.goal_side_marker: want 0-4, got %d", prefix, s.GoalSideMarker))
	}

	return errs
}

// Effective is a camera's config.yml-layout settings: Defaults with the
// camera's own Config deep-merged over it.
func (d Document) Effective(c Camera) map[string]any {
	return deepMerge(d.Defaults, c.Config)
}

// ModelsProto decodes Models, or returns nil if there are none.
func (d Document) ModelsProto() (*vision.SSL_GeometryModels, error) {
	if len(d.Models) == 0 {
		return nil, nil
	}

	data, err := json.Marshal(d.Models)
	if err != nil {
		return nil, err
	}

	models := &vision.SSL_GeometryModels{}
	if err := protojson.Unmarshal(data, models); err != nil {
		return nil, fmt.Errorf("models: %w", err)
	}

	return models, nil
}

// Proto decodes the locked calibration and checks it's complete.
func (c Calibration) Proto() (*vision.SSL_GeometryCameraCalibration, error) {
	data, err := json.Marshal(c.Camera)
	if err != nil {
		return nil, err
	}

	calib := &vision.SSL_GeometryCameraCalibration{}
	if err := protojson.Unmarshal(data, calib); err != nil {
		return nil, fmt.Errorf("camera: %w", err)
	}

	if err := proto.CheckInitialized(calib); err != nil {
		return nil, fmt.Errorf("camera: %w", err)
	}

	return calib, nil
}

// protoMap is msg as protojson with proto field names, decoded to plain
// values -- the form Models and Calibration.Camera are stored in.
func protoMap(msg proto.Message) (map[string]any, error) {
	data, err := protojson.MarshalOptions{UseProtoNames: true}.Marshal(msg)
	if err != nil {
		return nil, err
	}

	var m map[string]any
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, err
	}

	normalized, _ := normalize(m).(map[string]any)

	return normalized, nil
}

// fieldHash fingerprints the field dimensions a calibration was solved
// against. Short, since it only needs to notice a change, not resist attack.
func fieldHash(field geometry.FieldConfig) string {
	data, err := yaml.Marshal(field)
	if err != nil {
		return ""
	}

	sum := sha256.Sum256(data)

	return "sha256:" + hex.EncodeToString(sum[:8])
}

// camera returns a pointer to the camera with id, or nil.
func (d *Document) camera(id int) *Camera {
	for i := range d.Cameras {
		if d.Cameras[i].CameraID == id {
			return &d.Cameras[i]
		}
	}

	return nil
}

// clone deep-copies d through its YAML encoding.
func (d Document) clone() Document {
	data, err := yaml.Marshal(d)
	if err != nil {
		panic(fmt.Sprintf("config: marshal for clone: %v", err))
	}

	var out Document
	if err := yaml.Unmarshal(data, &out); err != nil {
		panic(fmt.Sprintf("config: unmarshal for clone: %v", err))
	}

	out.normalize()

	return out
}

// generic is d as plain YAML values -- what Diff compares.
func (d Document) generic() map[string]any {
	data, err := yaml.Marshal(d)
	if err != nil {
		panic(fmt.Sprintf("config: marshal for diff: %v", err))
	}

	var out map[string]any
	if err := yaml.Unmarshal(data, &out); err != nil {
		panic(fmt.Sprintf("config: unmarshal for diff: %v", err))
	}

	normalized, _ := normalize(out).(map[string]any)

	return normalized
}

// normalize canonicalizes every free-form map in d, so a value is equal to
// itself whether it arrived as YAML (ints) or JSON from the browser (all
// float64).
func (d *Document) normalize() {
	d.Models = normalizeMap(d.Models)
	d.Defaults = normalizeMap(d.Defaults)

	// Never null on the wire, whether the file had cameras: or not.
	if d.Cameras == nil {
		d.Cameras = []Camera{}
	}

	for i := range d.Cameras {
		c := &d.Cameras[i]
		c.Config = normalizeMap(c.Config)

		if c.Seed != nil && c.Seed.LineCorners == nil {
			c.Seed.LineCorners = [][2]int{}
		}

		if c.Calibration != nil {
			c.Calibration.Camera = normalizeMap(c.Calibration.Camera)
		}
	}
}

func normalizeMap(m map[string]any) map[string]any {
	if m == nil {
		return nil
	}

	out, _ := normalize(m).(map[string]any)

	return out
}

// normalize turns integral floats into ints and every number type into int
// or float64, recursively. Nested blocks become plain maps: yaml.v3 decodes
// a mapping inside a Settings as another Settings.
func normalize(v any) any {
	switch t := v.(type) {
	case Settings:
		return normalize(map[string]any(t))
	case map[string]any:
		out := make(map[string]any, len(t))
		for k, val := range t {
			out[k] = normalize(val)
		}

		return out
	case []any:
		out := make([]any, len(t))
		for i, val := range t {
			out[i] = normalize(val)
		}

		return out
	case float64:
		if t == math.Trunc(t) && math.Abs(t) < 1<<53 {
			return int(t)
		}

		return t
	case float32:
		return normalize(float64(t))
	case int64:
		return int(t)
	case uint64:
		return int(t)
	default:
		return v
	}
}

// deepMerge returns base with over merged on top: nested maps merge, anything
// else in over replaces. Neither input is modified.
func deepMerge(base, over map[string]any) map[string]any {
	out := make(map[string]any, len(base)+len(over))

	for k, v := range base {
		out[k] = deepCopy(v)
	}

	for k, v := range over {
		baseMap, baseIsMap := out[k].(map[string]any)
		overMap, overIsMap := v.(map[string]any)

		if baseIsMap && overIsMap {
			out[k] = deepMerge(baseMap, overMap)
		} else {
			out[k] = deepCopy(v)
		}
	}

	return out
}

func deepCopy(v any) any {
	switch t := v.(type) {
	case Settings:
		return deepMerge(t, nil)
	case map[string]any:
		return deepMerge(t, nil)
	case []any:
		out := make([]any, len(t))
		for i, val := range t {
			out[i] = deepCopy(val)
		}

		return out
	default:
		return v
	}
}

// DefaultBotHeightsFile is ssl-vision-processor's bot_heights_file when unset
// (src/Resources.cpp).
const DefaultBotHeightsFile = "robot-heights.yml"

// BotHeightsFile is the robot height table the cameras read, from Defaults'
// bot_heights_file, relative to the config folder.
func (d Document) BotHeightsFile() string {
	if path, ok := d.Defaults["bot_heights_file"].(string); ok && path != "" {
		return path
	}

	return DefaultBotHeightsFile
}
