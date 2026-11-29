import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VideoStream, type StreamEvents } from "./videoStream";
import { video as text } from "../text/video";

// Stand-ins for the browser pieces jsdom doesn't have: the socket, Media
// Source Extensions and a video element's buffered ranges. Each records what
// the stream did to it, and the test plays the browser's side by hand.

class FakeSocket {
  static all: FakeSocket[] = [];

  binaryType = "blob";
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string | ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.();
  }

  open(): void {
    this.onopen?.();
  }

  receive(data: unknown): void {
    this.onmessage?.({
      data: data instanceof ArrayBuffer ? data : JSON.stringify(data),
    });
  }
}

class FakeSourceBuffer {
  mode = "segments";
  updating = false;
  // What the stream asked for, in order.
  ops: string[] = [];
  // Set to make the next appendBuffer throw this.
  failNext: Error | null = null;
  // A full buffer refuses every append until a remove finishes.
  full = false;
  private removing = false;
  private onUpdateEnd: (() => void) | null = null;

  addEventListener(type: string, fn: () => void): void {
    if (type === "updateend") this.onUpdateEnd = fn;
  }

  appendBuffer(data: ArrayBuffer): void {
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = null;
      throw err;
    }
    if (this.full) throw new DOMException("full", "QuotaExceededError");
    this.ops.push(`append ${String(data.byteLength)}`);
    this.updating = true;
  }

  remove(start: number, end: number): void {
    this.ops.push(`remove ${String(start)}-${String(end)}`);
    this.updating = true;
    this.removing = true;
  }

  changeType(mime: string): void {
    this.ops.push(`type ${mime}`);
  }

  // The browser finishing the current append or remove.
  finish(): void {
    if (!this.updating) throw new Error("nothing in progress");
    this.updating = false;
    if (this.removing) this.full = false;
    this.removing = false;
    this.onUpdateEnd?.();
  }
}

class FakeMediaSource {
  static all: FakeMediaSource[] = [];
  static supported = new Set(['video/mp4; codecs="avc1.42E01E"']);

  static isTypeSupported(mime: string): boolean {
    return FakeMediaSource.supported.has(mime);
  }

  buffers: { mime: string; buffer: FakeSourceBuffer }[] = [];
  private onOpen: (() => void) | null = null;

  constructor() {
    FakeMediaSource.all.push(this);
  }

  addEventListener(type: string, fn: () => void): void {
    if (type === "sourceopen") this.onOpen = fn;
  }

  addSourceBuffer(mime: string): FakeSourceBuffer {
    const buffer = new FakeSourceBuffer();
    this.buffers.push({ mime, buffer });
    return buffer;
  }

  open(): void {
    this.onOpen?.();
  }
}

class FakeVideo {
  currentTime = 0;
  paused = true;
  error: { message: string } | null = null;
  src = "";
  plays = 0;
  loads = 0;
  // Buffered [start, end] ranges, in seconds.
  ranges: [number, number][] = [];
  private onError: (() => void) | null = null;

  get buffered(): {
    length: number;
    start: (i: number) => number;
    end: (i: number) => number;
  } {
    const ranges = this.ranges;
    return {
      length: ranges.length,
      start: (i) => ranges[i]?.[0] ?? 0,
      end: (i) => ranges[i]?.[1] ?? 0,
    };
  }

  addEventListener(type: string, fn: () => void): void {
    if (type === "error") this.onError = fn;
  }

  removeEventListener(type: string, fn: () => void): void {
    if (type === "error" && this.onError === fn) this.onError = null;
  }

  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }

  load(): void {
    this.loads++;
  }

  play(): Promise<void> {
    this.plays++;
    this.paused = false;
    return Promise.resolve();
  }

  fail(message: string): void {
    this.error = { message };
    this.onError?.();
  }
}

const CODEC = "avc1.42E01E";
const MIME = `video/mp4; codecs="${CODEC}"`;

function socket(): FakeSocket {
  const s = FakeSocket.all.at(-1);
  if (!s) throw new Error("no socket opened");
  return s;
}

function buffer(): FakeSourceBuffer {
  const b = FakeMediaSource.all.at(-1)?.buffers.at(-1)?.buffer;
  if (!b) throw new Error("no source buffer");
  return b;
}

let video: FakeVideo;
let events: { [K in keyof StreamEvents]: ReturnType<typeof vi.fn> };
let revoked: string[];

function start(mode: "full" | "keyframes" = "full"): VideoStream {
  const stream = new VideoStream(
    video as unknown as HTMLVideoElement,
    3,
    mode,
    events as unknown as StreamEvents,
  );
  stream.start();
  return stream;
}

// Connects, receives a format and opens the media source.
function playing(mode: "full" | "keyframes" = "full"): VideoStream {
  const stream = start(mode);
  socket().open();
  socket().receive({ type: "format", codec: CODEC, width: 640, height: 480 });
  FakeMediaSource.all.at(-1)?.open();
  return stream;
}

function bytes(n: number): ArrayBuffer {
  return new ArrayBuffer(n);
}

beforeEach(() => {
  FakeSocket.all = [];
  FakeMediaSource.all = [];
  revoked = [];
  video = new FakeVideo();
  events = { status: vi.fn(), format: vi.fn(), error: vi.fn() };
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("MediaSource", FakeMediaSource);
  let urls = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(
    () => `blob:${String(++urls)}`,
  );
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    revoked.push(url);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("VideoStream", () => {
  it("says so when the browser has no Media Source Extensions", () => {
    vi.stubGlobal("MediaSource", undefined);
    start();

    expect(events.error).toHaveBeenCalledWith(text.noMSE);
    expect(FakeSocket.all).toHaveLength(0);
  });

  it("connects to the camera's video socket in the mode asked for", () => {
    start("keyframes");

    expect(socket().url).toBe(
      `ws://${location.host}/ws/video/3?mode=keyframes`,
    );
    expect(socket().binaryType).toBe("arraybuffer");
  });

  it("passes status messages on", () => {
    start();
    const status = { type: "status", camera: 3, receiving: true, fps: 30 };
    socket().receive(status);

    expect(events.status).toHaveBeenCalledWith(status);
  });

  it("opens a sequence-mode buffer for the format and appends in order", () => {
    playing();

    expect(events.format).toHaveBeenCalledWith(
      expect.objectContaining({ codec: CODEC, width: 640 }),
    );
    expect(events.error).toHaveBeenLastCalledWith(null);
    expect(video.src).toBe("blob:1");
    expect(FakeMediaSource.all[0]?.buffers[0]?.mime).toBe(MIME);
    expect(buffer().mode).toBe("sequence");

    socket().receive(bytes(1));
    socket().receive(bytes(2));
    socket().receive(bytes(3));
    // One at a time: the next waits for the browser to finish the last.
    expect(buffer().ops).toEqual(["append 1"]);

    buffer().finish();
    buffer().finish();
    expect(buffer().ops).toEqual(["append 1", "append 2", "append 3"]);
  });

  it("queues segments that arrive before the media source opens", () => {
    start();
    socket().receive({ type: "format", codec: CODEC, width: 1, height: 1 });
    socket().receive(bytes(7));
    FakeMediaSource.all[0]?.open();

    expect(buffer().ops).toEqual(["append 7"]);
  });

  it("refuses a codec the browser can't play, and drops its segments", () => {
    start();
    socket().receive({ type: "format", codec: "hev1", width: 1, height: 1 });
    socket().receive(bytes(5));

    expect(events.error).toHaveBeenCalledWith(text.unsupportedCodec("hev1"));
    expect(FakeMediaSource.all).toHaveLength(0);
  });

  it("changes the buffer's type when the codec changes mid-stream", () => {
    FakeMediaSource.supported.add('video/mp4; codecs="avc1.640028"');
    playing();
    socket().receive({
      type: "format",
      codec: "avc1.640028",
      width: 1,
      height: 1,
    });
    socket().receive(bytes(4));

    expect(buffer().ops).toEqual([
      'type video/mp4; codecs="avc1.640028"',
      "append 4",
    ]);
    expect(FakeMediaSource.all).toHaveLength(1);
  });

  it("jumps to the newest frame when playback falls behind", () => {
    playing();
    socket().receive(bytes(1));
    video.ranges = [[0, 4]];
    video.currentTime = 2.5;
    buffer().finish();

    expect(video.currentTime).toBeCloseTo(3.9);
    expect(video.plays).toBe(1);
  });

  it("allows more lag in keyframes mode", () => {
    playing("keyframes");
    socket().receive(bytes(1));
    video.ranges = [[0, 4]];
    video.currentTime = 2.5;
    buffer().finish();

    expect(video.currentTime).toBe(2.5);
  });

  it("trims what was watched more than five seconds ago", () => {
    playing();
    socket().receive(bytes(1));
    video.ranges = [[0, 10]];
    video.currentTime = 9.5;
    buffer().finish();

    expect(buffer().ops).toEqual(["append 1", "remove 0-4.5"]);
  });

  it("makes room and retries when the buffer is full", () => {
    playing();
    video.ranges = [[0, 10]];
    video.currentTime = 9;
    buffer().full = true;
    socket().receive(bytes(8));
    socket().receive(bytes(9));

    // The watched part goes first, then the same segment again.
    expect(buffer().ops).toEqual(["remove 0-9"]);
    buffer().finish();
    buffer().finish();
    expect(buffer().ops).toEqual(["remove 0-9", "append 8", "append 9"]);
  });

  it("retries once there's something to remove, if nothing was yet", () => {
    playing();
    video.ranges = [[0, 10]];
    video.currentTime = 0.5;
    buffer().full = true;
    socket().receive(bytes(8));
    expect(buffer().ops).toEqual([]);

    // Playback moves on; the next segment's arrival tries again.
    video.currentTime = 9;
    socket().receive(bytes(9));
    buffer().finish();
    buffer().finish();
    expect(buffer().ops).toEqual(["remove 0-9", "append 8", "append 9"]);
  });

  it("starts over after any other append failure", () => {
    playing();
    buffer().failNext = new Error("bad segment");
    const first = socket();
    socket().receive(bytes(1));

    expect(events.error).toHaveBeenCalledWith(
      text.playbackFailed("Error: bad segment"),
    );
    expect(revoked).toEqual(["blob:1"]);
    expect(first.closed).toBe(true);
  });

  it("reconnects with backoff after the socket drops, and resets it on open", () => {
    start();
    socket().close();
    expect(events.error).toHaveBeenCalledWith(text.lostConnection);

    vi.advanceTimersByTime(499);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);

    socket().close();
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(3);

    socket().close();
    vi.advanceTimersByTime(1999);
    expect(FakeSocket.all).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(4);

    socket().open();
    socket().close();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.all).toHaveLength(5);
  });

  it("waits at most five seconds between attempts", () => {
    start();
    for (let i = 0; i < 6; i++) {
      socket().close();
      vi.advanceTimersByTime(5000);
    }
    const count = FakeSocket.all.length;
    socket().close();
    vi.advanceTimersByTime(4999);

    expect(FakeSocket.all).toHaveLength(count);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(count + 1);
  });

  it("starts over after a decode error, which makes the host resend", () => {
    playing();
    const first = socket();
    video.fail("bad frame");

    expect(events.error).toHaveBeenCalledWith(text.decodeError("bad frame"));
    expect(revoked).toEqual(["blob:1"]);
    expect(first.closed).toBe(true);

    vi.advanceTimersByTime(500);
    socket().receive({ type: "format", codec: CODEC, width: 1, height: 1 });
    expect(FakeMediaSource.all).toHaveLength(2);
  });

  it("stops for good: no reconnect, media released", () => {
    const stream = playing();
    const first = socket();
    stream.stop();
    vi.advanceTimersByTime(10_000);

    expect(first.closed).toBe(true);
    expect(FakeSocket.all).toHaveLength(1);
    expect(revoked).toEqual(["blob:1"]);
    expect(video.src).toBe("");

    // A decode error after stop is ignored.
    video.fail("late");
    expect(events.error).not.toHaveBeenCalledWith(text.decodeError("late"));
  });

  it("cancels a pending reconnect on stop", () => {
    const stream = start();
    socket().close();
    stream.stop();
    vi.advanceTimersByTime(10_000);

    expect(FakeSocket.all).toHaveLength(1);
  });
});
