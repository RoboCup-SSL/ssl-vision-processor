package main

import (
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/alerts"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/buildinfo"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/config"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/defaults"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/discovery"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/geometry"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/httpjson"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/hub"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/origins"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/snapshot"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/supervisor"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/v4l"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/video"
	"google.golang.org/protobuf/encoding/protojson"
)

type VisionServer struct {
	geometry *geometry.Geometry
	store    *config.Store
	status   StatusSource
	origins  *origins.Policy
	hub      *hub.Hub
	video    *video.Manager
	procs    *supervisor.Supervisor // nil when not supervising
	imgDir   string
}

func NewVisionServer(geom *geometry.Geometry, store *config.Store, status StatusSource, policy *origins.Policy, wsHub *hub.Hub, videos *video.Manager, procs *supervisor.Supervisor, imgDir string) http.Handler {
	s := &VisionServer{geometry: geom, store: store, status: status, origins: policy, hub: wsHub, video: videos, procs: procs, imgDir: imgDir}

	mux := http.NewServeMux()
	a := newAPI(mux)
	s.addRoutes(mux, a)
	a.ServeDocs()

	// A browser page from an untrusted origin can't change state; a trusted
	// one also gets CORS headers. A request must name this host by one of its
	// own names, against DNS rebinding.
	return policy.Handler(mux,
		http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			httpjson.Error(w, http.StatusForbidden, httpjson.CodeCrossOrigin, "cross-origin request refused; see -allowOrigin")
		}),
		http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			httpjson.Error(w, http.StatusMisdirectedRequest, httpjson.CodeUnknownHost, "this host doesn't answer to "+r.Host+"; add it with -allowHost")
		}))
}

// none is a route's input when it takes nothing.
type none = struct{}

// healthResponse says the host is up.
type healthResponse struct {
	// Status is always "ok".
	Status string `json:"status"`
	// Version is the host's build version, "dev" outside a release build.
	Version string `json:"version"`
}

// getHealth reports that the host is up and serving.
func (s *VisionServer) getHealth(*http.Request, none) (healthResponse, error) {
	return healthResponse{Status: "ok", Version: buildinfo.Version()}, nil
}

// listTopics lists the WebSocket topics /ws accepts.
func (s *VisionServer) listTopics(*http.Request, none) ([]string, error) {
	return s.hub.Topics(), nil
}

// getNetwork reports each multicast socket's address and what it hears:
// network.state on demand.
func (s *VisionServer) getNetwork(*http.Request, none) (NetworkState, error) {
	return s.status.Network(), nil
}

// listAlerts lists every problem the host sees right now, most serious first:
// alerts.state on demand.
func (s *VisionServer) listAlerts(*http.Request, none) ([]alerts.Alert, error) {
	return s.status.Alerts(), nil
}

// listInstances lists every ssl-vision-processor heard announcing itself on the vision
// group in the last 30 seconds, with the configuration it last announced, by
// camera_id then instance name. One unheard for 3 seconds is no longer live.
func (s *VisionServer) listInstances(*http.Request, none) ([]discovery.Instance, error) {
	return s.status.Instances(), nil
}

// wrapperPacket is an SSL_WrapperPacket as canonical protojson.
type wrapperPacket []byte

func (p wrapperPacket) MarshalJSON() ([]byte, error) { return p, nil }

// getGeometry serves the wrapper packet the host publishes: the field and
// every camera's calibration, as canonical protojson, the encoding the rest of
// the league already reads.
func (s *VisionServer) getGeometry(*http.Request, none) (wrapperPacket, error) {
	return protojson.Marshal(s.geometry.Snapshot())
}

// getSchema describes every ssl-vision-processor setting: type, fallback, bounds,
// and when a change takes effect.
func (s *VisionServer) getSchema(*http.Request, none) (config.Schema, error) {
	return config.CurrentSchema(), nil
}

// configResponse is the working document plus the store's state.
type configResponse struct {
	// ETag is the document's revision, for PATCH's If-Match.
	ETag     revision        `header:"ETag" json:"-"`
	Document config.Document `json:"document"`
	State    config.State    `json:"state"`
}

// getConfig serves the working document and the store's state. Its revision
// is also the ETag, for PATCH's If-Match.
func (s *VisionServer) getConfig(*http.Request, none) (configResponse, error) {
	doc, _ := s.store.Working()
	state := s.store.State()

	return configResponse{ETag: revision(state.Revision), Document: doc, State: state}, nil
}

// revision is a document revision as an ETag or If-Match value: "12".
type revision int64

func (r *revision) UnmarshalText(text []byte) error {
	n, err := strconv.ParseInt(strings.Trim(string(text), `"`), 10, 64)
	if err != nil {
		return errors.New(`want a revision such as "12"`)
	}

	*r = revision(n)

	return nil
}

func (r revision) String() string { return `"` + strconv.FormatInt(int64(r), 10) + `"` }

// revisionResponse answers a config write with the revision it left the
// working document at.
type revisionResponse struct {
	ETag     revision `header:"ETag" json:"-"`
	Revision int64    `json:"revision"`
}

func revisionOf(rev int64) revisionResponse {
	return revisionResponse{ETag: revision(rev), Revision: rev}
}

// putConfigRequest is a whole working document and the revision it's based
// on.
type putConfigRequest struct {
	// Revision is the revision the document is based on; a stale one is a 409.
	Revision int64           `json:"revision"`
	Document config.Document `json:"document"`
}

// putConfig replaces the working document and applies it live. Nothing is
// written to vision.yml until a save.
func (s *VisionServer) putConfig(_ *http.Request, req putConfigRequest) (revisionResponse, error) {
	rev, err := s.store.Update(req.Revision, req.Document)

	return revisionOf(rev), err
}

// patchConfigRequest is a merge patch and the revision it's based on.
type patchConfigRequest struct {
	// IfMatch is the revision the patch is based on, as GET /api/config's ETag
	// gives it.
	IfMatch revision `header:"If-Match" required:"true"`
	// Patch is merged into the working document's JSON: objects merge, null
	// removes a key, arrays (cameras) are replaced whole.
	Patch map[string]any `body:"application/merge-patch+json,application/json"`
}

// patchConfig merge-patches the working document and applies it live. It
// follows RFC 7396, for clients that change a few keys rather than resending
// the whole document. A stale If-Match is a 409, like PUT's stale revision.
func (s *VisionServer) patchConfig(_ *http.Request, in patchConfigRequest) (revisionResponse, error) {
	doc, current := s.store.Working()
	if int64(in.IfMatch) != current {
		return revisionResponse{}, config.ErrStale
	}

	doc, err := config.MergePatch(doc, in.Patch)
	if err != nil {
		return revisionResponse{}, err
	}

	next, err := s.store.Update(current, doc)

	return revisionOf(next), err
}

// listConfigFiles lists the YAML files in the config folder, for load and save-as.
func (s *VisionServer) listConfigFiles(*http.Request, none) ([]config.File, error) {
	return s.store.Files()
}

// saveRequest saves the working document at a revision.
type saveRequest struct {
	// Revision must be the current one; a stale one is a 409.
	Revision int64 `json:"revision"`
	// Force overwrites vision.yml even if it changed on disk since it was
	// loaded: the "overwrite disk" answer to the external-change prompt.
	Force bool `json:"force"`
}

// saveConfig writes the working document to vision.yml. A 409 disk_changed means
// the file was edited elsewhere since it was loaded (config.state's external
// describes how); force overwrites it anyway.
func (s *VisionServer) saveConfig(_ *http.Request, req saveRequest) (revisionResponse, error) {
	if err := s.store.Save(req.Revision, req.Force); err != nil {
		return revisionResponse{}, err
	}

	return revisionOf(s.store.Revision()), nil
}

// saveAsRequest saves the working document to another file.
type saveAsRequest struct {
	// Revision must be the current one; a stale one is a 409.
	Revision int64 `json:"revision"`
	// Name is the file to write: a file name in the config folder, not a path.
	Name string `json:"name"`
}

// saveConfigAs writes the working document to another file in the config folder. The
// host loads from, saves to, and watches that file from then on.
func (s *VisionServer) saveConfigAs(_ *http.Request, req saveAsRequest) (revisionResponse, error) {
	if req.Name == "" {
		return revisionResponse{}, &httpjson.Problem{Code: httpjson.CodeInvalid, Message: "name: required", Issues: []string{"name: required"}}
	}

	if err := s.store.SaveAs(req.Revision, req.Name); err != nil {
		return revisionResponse{}, err
	}

	return revisionOf(s.store.Revision()), nil
}

// loadRequest names a vision.yml to load.
type loadRequest struct {
	// Name is the file to load: a file name in the config folder, not a path.
	Name string `json:"name"`
}

// loadConfig switches to editing another vision.yml in the config folder. It replaces the working
// document, unsaved changes included, and applies it live.
func (s *VisionServer) loadConfig(_ *http.Request, req loadRequest) (revisionResponse, error) {
	if req.Name == "" {
		return revisionResponse{}, &httpjson.Problem{Code: httpjson.CodeInvalid, Message: "name: required", Issues: []string{"name: required"}}
	}

	if err := s.store.Load(req.Name); err != nil {
		return revisionResponse{}, err
	}

	return revisionOf(s.store.Revision()), nil
}

// reloadConfig accepts vision.yml as it is on disk. It discards unsaved changes:
// the "load from disk" answer to the external-change prompt, and "revert to
// disk".
func (s *VisionServer) reloadConfig(*http.Request, none) (revisionResponse, error) {
	if err := s.store.Reload(); err != nil {
		return revisionResponse{}, err
	}

	return revisionOf(s.store.Revision()), nil
}

// cameraRequest names a camera by camera_id.
type cameraRequest struct {
	// ID is the camera's camera_id.
	ID int `path:"id"`
}

// getEffectiveConfig lists every setting of one camera as its ssl-vision-processor
// runs it. Each value says where it comes from: the camera, the shared
// defaults, the host, or ssl-vision-processor's fallback.
func (s *VisionServer) getEffectiveConfig(_ *http.Request, in cameraRequest) (config.EffectiveConfig, error) {
	doc, _ := s.store.Working()

	return doc.EffectiveConfig(in.ID)
}

// lockCalibration locks the camera's latest live calibration. It's stored in
// the working document and published in place of whatever the camera sends;
// once saved, it survives restarts. A 409 no_live_calibration means none has
// been received yet.
func (s *VisionServer) lockCalibration(_ *http.Request, in cameraRequest) (revisionResponse, error) {
	rev, err := s.store.LockCalibration(in.ID)

	return revisionOf(rev), err
}

// unlockCalibration removes the camera's locked calibration. The host stops
// publishing any calibration for it, so its ssl-vision-processor calibrates again
// the next time it starts.
func (s *VisionServer) unlockCalibration(_ *http.Request, in cameraRequest) (revisionResponse, error) {
	rev, err := s.store.UnlockCalibration(in.ID)

	return revisionOf(rev), err
}

// listCaptureDevices lists this host's capture devices: candidates for a camera's
// camera.path, stable by-id and by-path links first. Empty on a machine
// without Video4Linux.
func (s *VisionServer) listCaptureDevices(*http.Request, none) ([]v4l.Device, error) {
	devices := v4l.List(v4l.System)
	if devices == nil {
		devices = []v4l.Device{}
	}

	return devices, nil
}

// listSnapshots lists the debug images on this host, by camera and view.
func (s *VisionServer) listSnapshots(*http.Request, none) ([]snapshot.Entry, error) {
	return snapshot.List(s.imgDir)
}

// listProcesses lists the ssl-vision-processors the host runs itself (-runCameras), by
// camera_id: processes.state on demand. Empty when it runs none.
func (s *VisionServer) listProcesses(*http.Request, none) ([]supervisor.Status, error) {
	return s.procs.Statuses(), nil
}

// restartProcess restarts the camera's ssl-vision-processor now, rather than
// waiting for a startup-only setting to change. A 404 not_found means the
// host doesn't run that camera's ssl-vision-processor; a 409 device_conflict that
// it's held back because another camera uses its device; a 409 no_camera that
// no camera driver is chosen for it.
func (s *VisionServer) restartProcess(_ *http.Request, in cameraRequest) ([]supervisor.Status, error) {
	if err := s.procs.Restart(in.ID); errors.Is(err, supervisor.ErrNotSupervised) {
		return nil, httpjson.Errorf(httpjson.CodeNotFound, "the host doesn't run camera %d's ssl-vision-processor; start the host with -runCameras", in.ID)
	} else if errors.Is(err, supervisor.ErrNoCamera) {
		return nil, httpjson.Errorf(httpjson.CodeNoCamera, "camera %d has no camera driver chosen", in.ID)
	} else if errors.Is(err, supervisor.ErrHeld) {
		return nil, httpjson.Errorf(httpjson.CodeDeviceConflict, "camera %d's ssl-vision-processor is held back: another camera uses its device", in.ID)
	} else if err != nil {
		return nil, err
	}

	return s.procs.Statuses(), nil
}

// respondConfigErr maps a handler's error to an httpjson error: one it
// returned as a Problem as is, caller mistakes 400 with each problem listed,
// conflicts 409 with a code, anything else a logged 500.
func respondConfigErr(w http.ResponseWriter, err error, logMsg string, logArgs ...any) {
	conflict := func(code string) {
		httpjson.Error(w, http.StatusConflict, code, err.Error())
	}

	var problem *httpjson.Problem

	switch {
	case errors.As(err, &problem):
		httpjson.Error(w, httpjson.StatusOf(problem.Code), problem.Code, problem.Message, problem.Issues...)
	case config.IsValidation(err):
		httpjson.Error(w, http.StatusBadRequest, httpjson.CodeInvalid, err.Error(), config.Issues(err)...)
	case errors.Is(err, config.ErrStale):
		conflict(httpjson.CodeStale)
	case errors.Is(err, config.ErrDiskChanged):
		conflict(httpjson.CodeDiskChanged)
	case errors.Is(err, config.ErrNoLiveCalibration):
		conflict(httpjson.CodeNoLiveCalibration)
	case errors.Is(err, config.ErrUnknownCamera):
		httpjson.Error(w, http.StatusNotFound, httpjson.CodeNotFound, err.Error())
	default:
		slog.Error(logMsg, append(logArgs, "err", err)...)
		httpjson.Error(w, http.StatusInternalServerError, httpjson.CodeInternal, "internal error")
	}
}

// fieldPresetResponse is one rulebook field.
type fieldPresetResponse struct {
	// Name is the division, e.g. "Division B".
	Name               string                       `json:"name"`
	Field              geometry.FieldConfig         `json:"field"`
	OptionalFieldLines geometry.OptionalLinesConfig `json:"optionalFieldLines"`
}

// listFieldPresets lists the rulebook field dimensions, Division A and B.
func (s *VisionServer) listFieldPresets(*http.Request, none) ([]fieldPresetResponse, error) {
	embedded, err := defaults.Presets()
	if err != nil {
		return nil, err
	}

	presets := make([]fieldPresetResponse, 0, len(embedded))

	for _, p := range embedded {
		field, optional, _, err := geometry.ParseFieldFile(p.Data, p.Name)
		if err != nil {
			return nil, err
		}

		presets = append(presets, fieldPresetResponse{Name: p.Name, Field: field, OptionalFieldLines: optional})
	}

	return presets, nil
}
