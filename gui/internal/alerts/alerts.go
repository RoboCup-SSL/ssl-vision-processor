// Package alerts decides every problem the host can see right now: which
// ones, how serious, and the facts behind each. Clients word and link them
// themselves, keyed by Code; Message is a plain English fallback for those
// that don't, such as logs and scripts.
package alerts

import (
	"cmp"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"

	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/config"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/detections"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/multicast"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/peers"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/referee"
	"github.com/RoboCup-SSL/ssl-vision-processor/gui/internal/supervisor"
)

// Severities, most serious first.
const (
	Error   = "error"   // broken: something isn't working
	Warning = "warning" // likely wrong: fix before a match
	Caution = "caution" // worth knowing, often fine
)

// Codes. A camera warning from config's CameraStatus keeps its own code.
const (
	CodeRenderFailed      = "render_failed"
	CodeCameraIDConflict  = "camera_id_conflict"
	CodeRegionUncovered   = "region_uncovered"
	CodeCameraUnplaced    = "camera_unplaced"
	CodeFileChanged       = "file_changed"
	CodeSocketProblem     = "socket_problem"
	CodeSocketSilent      = "socket_silent"
	CodeHeightsUnreadable = "heights_unreadable"
	CodeTeamDefaultHeight = "team_default_height"
	CodeLoopbackMulticast = "loopback_multicast_off"
	CodeSenderConflict    = "sender_conflict"
	CodeFirstRun          = "first_run_not_publishing"
	CodeDeviceConflict    = "device_conflict"
	CodeProcessCrashing   = "process_crashing"
	CodeCameraNotSelected = "camera_not_selected"
	CodeDuplicatePackets  = "duplicate_packets"
)

// crashingAfter is how many failed runs in a row make a supervised
// ssl-vision-processor's crashes an alert: one can be a slow device, two is a loop.
const crashingAfter = 2

// Alert is one problem.
type Alert struct {
	// ID is stable while the problem lasts, for keyed lists.
	ID       string `json:"id"`
	Code     string `json:"code"`
	Severity string `json:"severity" enum:"error,warning,caution"`
	CameraID *int   `json:"cameraId,omitempty"`
	// Params are the facts the alert is about, named per code.
	Params  map[string]any `json:"params,omitempty"`
	Message string         `json:"message"`
}

// cameraWarnings are config.CameraStatus warning codes by severity. Codes
// not listed are cautions.
var cameraWarnings = map[string]string{
	config.WarningFieldChanged:              Warning,
	config.WarningCalibrationAspectMismatch: Warning,
	config.WarningSeedStale:                 Warning,
	config.WarningSeedAspectMismatch:        Warning,
	config.WarningUnknownSetting:            Warning,
	config.WarningSeedRescalable:            Caution,
	config.WarningSeedResolutionUnknown:     Caution,
}

// Codes is every alert code Collect can raise, sorted: its own and the
// camera warning codes it passes through.
func Codes() []string {
	codes := append([]string{
		CodeRenderFailed, CodeCameraIDConflict, CodeRegionUncovered, CodeCameraUnplaced, CodeFileChanged,
		CodeSocketProblem, CodeSocketSilent, CodeHeightsUnreadable, CodeTeamDefaultHeight, CodeLoopbackMulticast,
		CodeSenderConflict, CodeFirstRun, CodeDeviceConflict, CodeProcessCrashing,
		CodeCameraNotSelected, CodeDuplicatePackets,
	}, config.WarningCodes...)

	slices.Sort(codes)

	return codes
}

// Network is what the host's sockets report, and the ssl-vision-processors it
// runs itself.
type Network struct {
	Vision            multicast.Status
	GC                multicast.Status
	Tracker           multicast.Status
	Sources           []detections.Source
	Referee           referee.State
	Loopback          string
	LoopbackMulticast bool
	// Networked is whether any interface besides loopback is in use.
	Networked bool
	// VideoDuplicates are, by camera, senders of its video heard on several
	// interfaces; the other sockets' are in their Status.
	VideoDuplicates map[int][]multicast.Duplicate
	// Conflicts are things claimed by more senders than they should be.
	Conflicts []peers.Conflict
	// Processes are the host's own ssl-vision-processors (-runCameras).
	Processes []supervisor.Status
}

// conflictSeverity is how serious each kind of sender conflict is: a second
// calibration or field geometry source changes what every ssl-vision-processor
// uses, and two ssl-vision-processors announcing one instance name can't be told
// apart to configure; two game controllers or video streams only confuse what's shown, in
// a lab. On a competition field Collect raises those to errors too: a match
// can't run with two game controllers, and setup needs every camera's video.
var conflictSeverity = map[string]string{
	peers.KindCalibration: Error,
	peers.KindGeometry:    Error,
	peers.KindInstance:    Error,
	peers.KindReferee:     Warning,
	peers.KindVideo:       Warning,
}

// Collect lists every alert for the working document doc, the store's state,
// and the network, most serious first.
func Collect(doc config.Document, state config.State, net Network) []Alert {
	out := []Alert{}

	add := func(a Alert) { out = append(out, a) }

	if doc.FirstRun {
		add(Alert{
			ID: "first-run", Code: CodeFirstRun, Severity: Warning,
			Message: "Nothing is published on the network until the configuration is saved for the first time.",
		})
	}

	for _, p := range net.Processes {
		held := p.State == supervisor.StateConflict || p.State == supervisor.StateNoCamera
		if !held && p.Crashes >= crashingAfter {
			last := LastLine(p.Output)
			add(Alert{
				ID: "crashing-" + strconv.Itoa(p.CameraID), Code: CodeProcessCrashing, Severity: Error, CameraID: ptr(p.CameraID),
				Params:  map[string]any{"crashes": p.Crashes, "exit": p.LastExit, "lastLine": last},
				Message: fmt.Sprintf("Camera %d's ssl-vision-processor keeps exiting (%d times in a row, %s): %s", p.CameraID, p.Crashes, p.LastExit, last),
			})
		}

		if p.State != supervisor.StateConflict {
			continue
		}

		add(Alert{
			ID: "device-" + strconv.Itoa(p.CameraID), Code: CodeDeviceConflict, Severity: Error, CameraID: ptr(p.CameraID),
			Params:  map[string]any{"conflict": p.Conflict},
			Message: fmt.Sprintf("Camera %d's ssl-vision-processor isn't started: %s.", p.CameraID, p.Conflict),
		})
	}

	for _, c := range doc.Cameras {
		driver, _ := doc.CaptureDevice(c)
		if driver != config.DriverNone {
			continue
		}

		// A camera the host writes no config for has its own; if it's
		// sending, it has a driver, whatever this document says.
		if c.ConfigPath == "" && len(receivingAddresses(net.Sources, c.CameraID)) > 0 {
			continue
		}

		severity := Warning
		if doc.CompetitionField {
			severity = Error
		}

		add(Alert{
			ID: "no-camera-" + strconv.Itoa(c.CameraID), Code: CodeCameraNotSelected, Severity: severity, CameraID: ptr(c.CameraID),
			Message: fmt.Sprintf("Camera %d has no camera driver chosen, so its ssl-vision-processor can't run.", c.CameraID),
		})
	}

	for _, id := range sortedKeys(state.RenderErrors) {
		add(Alert{
			ID: "render-" + strconv.Itoa(id), Code: CodeRenderFailed, Severity: Error, CameraID: &id,
			Params:  map[string]any{"error": state.RenderErrors[id]},
			Message: fmt.Sprintf("Camera %d's config.yml couldn't be written: %s", id, state.RenderErrors[id]),
		})
	}

	for id := range doc.CameraCount() {
		receiving := receivingAddresses(net.Sources, id)

		if len(receiving) > 1 {
			add(Alert{
				ID: "conflict-" + strconv.Itoa(id), Code: CodeCameraIDConflict, Severity: Error, CameraID: ptr(id),
				Params:  map[string]any{"addresses": receiving},
				Message: fmt.Sprintf("Camera %d is being sent from %d places at once: %v", id, len(receiving), receiving),
			})
		}

		if !hasCamera(doc, id) {
			add(Alert{
				ID: "uncovered-" + strconv.Itoa(id), Code: CodeRegionUncovered, Severity: Warning,
				Params:  map[string]any{"slot": id},
				Message: fmt.Sprintf("No camera covers region %d of %d.", id, doc.CameraCount()),
			})
		}
	}

	for _, s := range net.Sources {
		if hasCamera(doc, int(s.CameraID)) {
			continue
		}

		add(Alert{
			ID: fmt.Sprintf("unplaced-%d-%s", s.CameraID, s.Address), Code: CodeCameraUnplaced, Severity: Warning,
			Params:  map[string]any{"slot": s.CameraID, "address": s.Address},
			Message: fmt.Sprintf("Camera %d is sending from %s but isn't in the layout.", s.CameraID, s.Address),
		})
	}

	for _, status := range state.Cameras {
		for _, w := range status.Warnings {
			add(Alert{
				ID: fmt.Sprintf("camera-%d-%s", status.CameraID, w.Code), Code: w.Code,
				Severity: cmp.Or(cameraWarnings[w.Code], Caution), CameraID: ptr(status.CameraID),
				Message: w.Message,
			})
		}
	}

	if ext := state.External; ext != nil {
		add(Alert{
			ID: "file-changed", Code: CodeFileChanged, Severity: Warning,
			Params:  map[string]any{"path": state.Path, "error": ext.Error, "changes": len(ext.Changes)},
			Message: fmt.Sprintf("%s was changed outside the GUI.", state.Path),
		})
	}

	for _, socket := range []struct {
		kind   string
		status multicast.Status
	}{{"vision", net.Vision}, {"gc", net.GC}, {"tracker", net.Tracker}} {
		params := map[string]any{"socket": socket.kind, "address": socket.status.Address}

		switch {
		case socket.status.Problem != "":
			params["problem"] = socket.status.Problem
			add(Alert{
				ID: "socket-" + socket.kind, Code: CodeSocketProblem, Severity: Error, Params: params,
				Message: fmt.Sprintf("The %s socket on %s isn't open: %s", socket.kind, socket.status.Address, socket.status.Problem),
			})
		case !socket.status.Receiving:
			// Running without an autoref is normal.
			if socket.kind == "tracker" {
				continue
			}

			// Off a competition field a game controller is optional: lab use
			// often runs without one. On one, a match can't run without it.
			if socket.kind == "gc" && !doc.CompetitionField {
				continue
			}

			severity := Warning

			switch {
			case socket.kind == "gc":
				severity = Error
			case socket.status.LastHeard == nil && !doc.CompetitionField && !running(net.Processes):
				// A lab where no ssl-vision-processor has been started yet.
				severity = Caution
			}

			params["everHeard"] = socket.status.LastHeard != nil
			add(Alert{
				ID: "silent-" + socket.kind, Code: CodeSocketSilent, Severity: severity, Params: params,
				Message: fmt.Sprintf("Nothing is arriving on the %s socket (%s).", socket.kind, socket.status.Address),
			})
		}
	}

	if ref := net.Referee; ref.HeightsError != "" {
		add(Alert{
			ID: "heights-unreadable", Code: CodeHeightsUnreadable, Severity: Warning,
			Params:  map[string]any{"file": ref.HeightsFile, "error": ref.HeightsError},
			Message: fmt.Sprintf("The robot height table %s can't be read: %s", ref.HeightsFile, ref.HeightsError),
		})
	} else {
		for _, color := range []string{"yellow", "blue"} {
			issue := HeightIssue(doc, state, net, color)
			if issue == "" {
				continue
			}

			severity := Warning

			switch {
			case doc.CompetitionField:
				severity = Error
			case issue == IssueNoHeight && net.Referee.Heard == nil:
				// Nothing set, and no game controller to name a team: a lab
				// may never need it.
				severity = Caution
			}

			team := teamName(net, color)
			add(Alert{
				ID: "team-height-" + color, Code: CodeTeamDefaultHeight, Severity: severity,
				Params:  map[string]any{"color": color, "team": team, "issue": issue},
				Message: fmt.Sprintf("The %s team's robots get ssl-vision-processor's default height: %s.", color, issueText[issue]),
			})
		}
	}

	for _, c := range net.Conflicts {
		senders := make([]string, len(c.Senders))
		for i, s := range c.Senders {
			senders[i] = s.String()
		}

		severity := cmp.Or(conflictSeverity[c.Kind], Warning)
		if doc.CompetitionField {
			severity = Error
		}

		add(Alert{
			ID: "sender-" + c.Kind + "-" + c.Subject, Code: CodeSenderConflict,
			Severity: severity, CameraID: c.CameraID,
			Params:  map[string]any{"kind": c.Kind, "subject": c.Subject, "senders": senders},
			Message: fmt.Sprintf("%s is coming from %d senders: %v", c.Subject, len(senders), senders),
		})
	}

	for _, d := range duplicates(net) {
		add(Alert{
			ID: "duplicates-" + strings.Join(d.interfaces, "-"), Code: CodeDuplicatePackets, Severity: Warning,
			Params:  map[string]any{"interfaces": d.interfaces, "streams": d.streams, "senders": d.senders},
			Message: fmt.Sprintf("Packets arrive on %v at once, so each is heard more than once (%v from %v).", d.interfaces, d.streams, d.senders),
		})
	}

	// With a network, programs on this machine hear each other through it.
	if !net.LoopbackMulticast && !net.Networked {
		add(Alert{
			ID: "loopback-multicast", Code: CodeLoopbackMulticast, Severity: Warning,
			Params:  map[string]any{"interface": net.Loopback},
			Message: fmt.Sprintf("Multicast is off on %s and no network is in use, so programs on this machine can't hear each other.", net.Loopback),
		})
	}

	rank := map[string]int{Error: 0, Warning: 1, Caution: 2}
	slices.SortStableFunc(out, func(a, b Alert) int { return rank[a.Severity] - rank[b.Severity] })

	return out
}

// Height issues: why a color's robots would get ssl-vision-processor's default
// height.
const (
	IssueNotInTable    = "notInTable"    // the game controller's team isn't in the table, no choice
	IssueNoHeight      = "noHeight"      // no game controller team and no choice for the color
	IssueCustomMissing = "customMissing" // a custom height chosen but not entered yet
	IssueUnsaved       = "unsaved"       // a choice not written to disk yet
)

var issueText = map[string]string{
	IssueNotInTable:    "the team isn't in the height table",
	IssueNoHeight:      "no team is named and no height is set",
	IssueCustomMissing: "a custom height is chosen but not entered",
	IssueUnsaved:       "the height choice isn't saved yet",
}

// HeightIssue is why color's robots would get ssl-vision-processor's default
// height, or "" if they have a known one.
func HeightIssue(doc config.Document, state config.State, net Network, color string) string {
	team := teamName(net, color)

	// On a competition field choices are kept by team, and nothing is playing
	// until the game controller names one; the game controller alert covers
	// that. Off one they're kept by color.
	var key string

	var own *config.TeamOverride

	switch {
	case doc.CompetitionField && team == "":
		return ""
	case doc.CompetitionField:
		key = "teams.overrides." + team

		if doc.Teams != nil {
			if o, ok := doc.Teams.Overrides[team]; ok {
				own = &o
			}
		}
	default:
		key = "teams.by_color." + color

		if doc.Teams != nil && doc.Teams.ByColor != nil {
			own = map[string]*config.TeamOverride{"yellow": doc.Teams.ByColor.Yellow, "blue": doc.Teams.ByColor.Blue}[color]
		}
	}

	switch {
	case own == nil && team == "":
		return IssueNoHeight
	case own == nil:
		if _, ok := net.Referee.Heights[team]; !ok {
			return IssueNotInTable
		}

		return ""
	case own.Name == "" && own.Height == nil:
		return IssueCustomMissing
	case unsaved(state, key):
		return IssueUnsaved
	}

	return ""
}

// unsaved is whether the saved file lacks the choice at key as it is now.
// Paths are compared whole, since team names can contain dots ("N.R.G").
func unsaved(state config.State, key string) bool {
	paths := []string{"teams", "teams.overrides", "teams.by_color", key, key + ".name", key + ".height"}

	for _, c := range state.Changes {
		if slices.Contains(paths, c.Path) {
			return true
		}
	}

	return false
}

// teamName is the team the game controller puts in color, or "" if none, or
// if the game controller has gone quiet (its last names may be a past
// match's).
func teamName(net Network, color string) string {
	if !net.GC.Receiving || net.Referee.Heard == nil {
		return ""
	}

	if color == "yellow" {
		return net.Referee.Yellow.Name
	}

	return net.Referee.Blue.Name
}

func receivingAddresses(sources []detections.Source, id int) []string {
	out := []string{}

	for _, s := range sources {
		if int(s.CameraID) == id && s.Receiving {
			out = append(out, s.Address)
		}
	}

	return out
}

func hasCamera(doc config.Document, id int) bool {
	return slices.ContainsFunc(doc.Cameras, func(c config.Camera) bool { return c.CameraID == id })
}

func sortedKeys(m map[int]string) []int {
	keys := make([]int, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}

	slices.Sort(keys)

	return keys
}

func ptr(v int) *int { return &v }

// LastLine is the last non-blank line of a process's output: usually why it
// exited.
func LastLine(output []string) string {
	for i := len(output) - 1; i >= 0; i-- {
		if line := strings.TrimSpace(output[i]); line != "" {
			return line
		}
	}

	return ""
}

// running is whether the host is running any ssl-vision-processor itself: one
// announces itself every second, so silence then is a fault.
func running(processes []supervisor.Status) bool {
	return slices.ContainsFunc(processes, func(p supervisor.Status) bool { return p.State == supervisor.StateRunning })
}

// duplicate is everything arriving on one set of interfaces at once.
type duplicate struct {
	interfaces []string
	streams    []string // "vision", "gc", "tracker", "camera 0 video"
	senders    []string
}

// duplicates groups every socket's duplicates by the interfaces involved: one
// wiring mistake is one alert, however many senders it doubles.
func duplicates(net Network) []*duplicate {
	byInterfaces := map[string]*duplicate{}

	record := func(stream string, found []multicast.Duplicate) {
		for _, f := range found {
			key := strings.Join(f.Interfaces, " ")

			d := byInterfaces[key]
			if d == nil {
				d = &duplicate{interfaces: f.Interfaces}
				byInterfaces[key] = d
			}

			if !slices.Contains(d.streams, stream) {
				d.streams = append(d.streams, stream)
			}

			if !slices.Contains(d.senders, f.Address) {
				d.senders = append(d.senders, f.Address)
			}
		}
	}

	record("vision", net.Vision.Duplicates)
	record("gc", net.GC.Duplicates)
	record("tracker", net.Tracker.Duplicates)

	for _, id := range slices.Sorted(maps.Keys(net.VideoDuplicates)) {
		record(fmt.Sprintf("camera %d video", id), net.VideoDuplicates[id])
	}

	out := []*duplicate{}
	for _, key := range slices.Sorted(maps.Keys(byInterfaces)) {
		out = append(out, byInterfaces[key])
	}

	return out
}
