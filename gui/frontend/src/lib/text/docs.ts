// Resolution docs for known alerts, behind the Alerts page's "How to fix":
// short, self-contained steps an operator can follow at the field. An alert
// links to one by id (AlertAction "doc"); the Alerts page shows it in a
// dialog. Add a doc here, then reference it
// from the alert in alerts/alerts.ts.
//
// Each step is plain text; a step starting with "$ " is shown as a command.

export interface ResolutionDoc {
  title: string;
  // Why it happens, in a sentence or two.
  cause: string;
  steps: string[];
}

export const RESOLUTION_DOCS = {
  "config-render-failed": {
    title: "A camera's config.yml can't be written",
    cause:
      "The host regenerates each local camera's config.yml from vision.yml on every change. Writing it failed, so that ssl-vision-processor keeps its old settings.",
    steps: [
      "Read the error on the alert: usually a missing directory or a permission problem.",
      "Check the camera's config_path in vision.yml points somewhere this host can write.",
      "Fix the path or permissions; the host retries on the next change.",
    ],
  },
  "camera-id-conflict": {
    title: "Two ssl-vision-processors send the same camera ID",
    cause:
      "Each ssl-vision-processor must have its own cam_id. Two with the same one overwrite each other's detections and fight over one calibration.",
    steps: [
      "Open Layout and note the addresses listed for this camera ID.",
      "On one of those machines, change cam_id in its config.yml to the free region it actually covers.",
      "Restart that ssl-vision-processor. The conflict clears within a few seconds.",
    ],
  },
  "socket-problem": {
    title: "A network socket isn't fully open",
    cause:
      "The host couldn't join the multicast group or open a send socket, often because no network interface is usable (cable unplugged, suspended, or every interface skipped).",
    steps: [
      "Check the machine's network cable or Wi-Fi.",
      "On the Network page, check the host interfaces: with Auto off, at least one must be selected.",
      "The host retries every 5 s; nothing needs restarting once the network is back.",
    ],
  },
  "vision-silent": {
    title: "No detections heard",
    cause:
      "No ssl-vision-processor detection packets arrived on the vision address. Either nothing is running, or the address, port, or network differs.",
    steps: [
      "Check at least one ssl-vision-processor is running.",
      "On the Network page, check the vision address and port match its config.yml (defaults.network in vision.yml).",
      "Check both machines are on the same network and the switch passes multicast.",
    ],
  },
  "gc-silent": {
    title: "No game controller heard",
    cause:
      "No referee messages arrived on the game controller address. Fine when no game controller is running.",
    steps: [
      "If a game controller should be running, check its publish address and port match the Network page.",
      "Check both machines are on the same network.",
    ],
  },
  "sender-conflict-calibration": {
    title: "A camera's calibration comes from several senders",
    cause:
      "Each camera's calibration should come from its own ssl-vision-processor only. Another GUI host, a test, or a second ssl-vision-processor with the same cam_id is also sending one, and whichever arrived last is what every ssl-vision-processor for that camera uses instead of calibrating.",
    steps: [
      "Read the senders on the alert: address, port, and hostname. The host's log has the same, under 'several senders claim the same thing'.",
      "A sender on port 10006 is an ssl-vision-processor; any other port is usually another GUI host or a tool.",
      "Stop the one that shouldn't be there, or move it to its own vision address and port.",
      "Then unlock this camera's calibration on the Geometry page and restart its ssl-vision-processor so it calibrates again.",
    ],
  },
  "sender-conflict-geometry": {
    title: "Another host is publishing field geometry",
    cause:
      "This GUI host publishes the field and every camera's calibration once a second. Another host doing the same on this vision address makes ssl-vision-processors switch between the two.",
    steps: [
      "Read the sender on the alert: address, port, and hostname. 'this machine' means another program here, such as a second GUI host, a test, or geom_publisher.py.",
      "Stop it, or move one of the two to its own vision address and port on the Network page.",
    ],
  },
  "sender-conflict-referee": {
    title: "Several game controllers are sending",
    cause:
      "Referee messages arrive from more than one sender on the game controller address, so the teams and commands seen here switch between them.",
    steps: [
      "Read the senders on the alert: address, port, and hostname.",
      "Stop the game controller that shouldn't run, or move it to another address and port.",
    ],
  },
  "duplicate-packets": {
    title: "The same packets arrive on several interfaces",
    cause:
      "One sender's multicast reaches this machine through more than one network interface: two interfaces on one network, or a switch or cable joining two networks that should be separate. Each packet is then heard more than once, which wastes bandwidth and CPU.",
    steps: [
      "Open the Network page and turn off automatic host interfaces.",
      "Leave on only the interface on the field network. Camera (PoE) interfaces don't need to be used.",
      "If the networks should be separate, check the cabling and the switch's VLANs.",
    ],
  },
  "sender-conflict-video": {
    title: "A camera's video comes from several senders",
    cause:
      "Two ssl-vision-processors stream to the same address, usually because they share a cam_id or stream settings. The video interleaves both and breaks up.",
    steps: [
      "Read the senders on the alert: address, port, and hostname.",
      "Give each ssl-vision-processor its own cam_id, or change one's stream settings.",
    ],
  },
  "team-height-missing": {
    title: "A team would get a default robot height",
    cause:
      "ssl-vision-processor looks each team up in its height table by its exact game controller name. A team that isn't listed keeps that color's previous height: the table's mean before any known team has played, otherwise the last known team's, which after a color switch is the other team's. Robots are then placed at the wrong height, which shifts them on the field.",
    steps: [
      "Open the Teams page and find the team in its list.",
      "Turn off Derive from game controller, then pick the table entry that matches the team, or Custom and enter its robot height in mm.",
      "Save. The override is kept by team name, so it follows the team if the colors are switched.",
      "Until ssl-vision-processor reads these overrides, also add the team to the height table (bot_heights_file, robot-heights.yml by default) under its exact game controller name, and restart the ssl-vision-processors.",
    ],
  },
  "device-conflict": {
    title: "Two cameras would open one device",
    cause:
      "The host runs every camera's ssl-vision-processor itself (-runCameras), and two cameras name the same capture device: the same driver and device, or two names for one /dev/video node. Only the lower camera ID is started; the other waits, so they don't fight over the camera.",
    steps: [
      "Open the camera on the Camera page and choose its own device under camera, or remove the camera if it's a leftover.",
      "It starts by itself as soon as its device is free. Nothing needs restarting.",
    ],
  },
  "camera-not-selected": {
    title: "No camera driver selected",
    cause:
      "A new configuration doesn't guess which camera you have (driver DUMMY). ssl-vision-processor exits with that driver, so a host that runs the cameras (-runCameras) waits for you to choose one.",
    steps: [
      "Open the Camera page and choose the driver: OPENCV for a webcam, SPINNAKER for FLIR, MVIMPACT for Bluefox3, DC1394 for FireWire.",
      "Choose the device too if there's more than one.",
      "With -runCameras it starts by itself. Otherwise restart that camera's ssl-vision-processor.",
    ],
  },
  "process-crashing": {
    title: "A camera's ssl-vision-processor keeps exiting",
    cause:
      "The host runs every camera's ssl-vision-processor itself (-runCameras) and restarts one that exits, waiting longer each time. This one has failed several times in a row, usually because it can't open its camera: the wrong driver, a device that's missing or busy, or a driver the build doesn't include.",
    steps: [
      "Read its last output, here and in full at the bottom of the Camera page. It usually names the problem.",
      "Check the camera's driver and device on the Camera page. A webcam needs OPENCV and a /dev/video path; SPINNAKER, what a file without a driver means, is for FLIR cameras only.",
      "Check nothing else has the camera open (another ssl-vision-processor, a video call, cheese).",
      "It restarts by itself after each change. Nothing else needs restarting.",
    ],
  },
  "first-run": {
    title: "Nothing is published until you save",
    cause:
      "The host created this configuration itself, so nobody has confirmed the field yet. Until then it sends nothing to the vision network, so trying out the GUI can't disturb a real setup.",
    steps: [
      "Check the field, with the setup wizard if you like.",
      "Save the configuration from the settings menu. The host starts publishing straight away.",
    ],
  },
  "heights-unreadable": {
    title: "The robot height table can't be read",
    cause:
      "ssl-vision-processor needs its bot_heights_file to place robots at the right height, and fails to start without it.",
    steps: [
      "Check the file named by vision.yml's defaults.bot_heights_file (robot-heights.yml when unset) is in the config folder. The host prints that folder at startup.",
      "Check the file is valid YAML: one `team name: height in mm` per line.",
    ],
  },
  "loopback-multicast-off": {
    title: "Multicast is off on the loopback interface",
    cause:
      "This machine has no network in use, so its programs (an ssl-vision-processor and the GUI on one laptop) can only reach each other over loopback, where Ubuntu turns multicast off.",
    steps: [
      "Connect a network, or turn loopback multicast on until the next reboot:",
      "$ sudo ip link set lo multicast on",
      "$ sudo ip route add 224.0.0.0/4 dev lo src 127.0.0.1",
      "With automatic interfaces the GUI then uses lo by itself. Restart any ssl-vision-processor already running.",
      "Before connecting a network again, remove the route, or multicast keeps going to loopback only:",
      "$ sudo ip route del 224.0.0.0/4 dev lo",
    ],
  },
  "region-uncovered": {
    title: "A region of the field has no camera",
    cause:
      "The camera count splits the field into regions, and no camera is assigned to this one. Nothing there is detected.",
    steps: [
      "Open Layout.",
      "Assign a camera to the region, add the ssl-vision-processor heard for it, or lower the camera count.",
    ],
  },
  "camera-unplaced": {
    title: "An ssl-vision-processor isn't in the layout",
    cause:
      "Detections arrive with a camera ID that no camera in vision.yml has, so the GUI can't configure or calibrate it.",
    steps: [
      "Open Layout and find it under Heard but not placed.",
      "Add it as a camera, or fix its cam_id if it's wrong.",
    ],
  },
  "file-changed": {
    title: "vision.yml changed on disk",
    cause:
      "Something other than this GUI edited vision.yml since it was loaded or saved.",
    steps: [
      "Open the settings menu (gear, top right).",
      "Load from disk to take the file's version, or Save to overwrite it with the GUI's.",
    ],
  },
  "seed-stale": {
    title: "Line corners were picked for another region",
    cause:
      "The camera moved to a different region (Layout), so its picked corners mark the wrong field corners.",
    steps: [
      "Open the camera's Geometry tab.",
      "Move the corner markers onto the corners of the new region; the first goes on the region's (minX, minY) corner, as the picker says.",
      "Restart the ssl-vision-processor so it recalibrates.",
    ],
  },
  "seed-resolution": {
    title: "Line corners don't match the camera resolution",
    cause:
      "The corners were picked on an image of a different size than the camera now sends.",
    steps: [
      "Open the camera's Geometry tab.",
      "Same aspect ratio: use Rescale corners. Different aspect ratio: re-pick them.",
    ],
  },
  "seed-resolution-unknown": {
    title: "Line corners have no recorded resolution",
    cause:
      "They were saved before the resolution was recorded (e.g. imported from an old config.yml), so a resolution change can't be detected.",
    steps: [
      "Open the camera's Geometry tab and move any marker; that records the resolution.",
    ],
  },
  "calibration-field-changed": {
    title: "Locked calibration predates a field change",
    cause:
      "The field dimensions changed after this calibration was locked, so it was solved against the old field lines.",
    steps: [
      "Open the camera's Geometry tab.",
      "Unlock the calibration and restart the ssl-vision-processor to recalibrate, then lock the new one.",
    ],
  },
  "calibration-resolution": {
    title: "Locked calibration doesn't match the camera resolution",
    cause:
      "The calibration was solved at a different aspect ratio than the camera now sends; ssl-vision-processor can't rescale it.",
    steps: [
      "Open the camera's Geometry tab.",
      "Unlock, restart the ssl-vision-processor to recalibrate, then lock again.",
    ],
  },
} satisfies Record<string, ResolutionDoc>;

export type DocId = keyof typeof RESOLUTION_DOCS;
