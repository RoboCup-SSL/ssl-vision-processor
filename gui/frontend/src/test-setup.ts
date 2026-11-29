// Unit test setup: no host to talk to, so the WebSocket client is replaced
// by a closed connection whose topics never publish.
import { vi } from "vitest";

vi.mock("./lib/bus.svelte", () => ({
  connection: { state: "closed" },
  onTopic: () => () => undefined,
  topicState: () => ({ current: null }),
}));

// Adds a method jsdom leaves out, where it isn't a function yet.
function polyfill(target: object, name: string, value: unknown): void {
  if (typeof (target as Record<string, unknown>)[name] !== "function") {
    Object.defineProperty(target, name, {
      value,
      configurable: true,
      writable: true,
    });
  }
}

// jsdom has no matchMedia, which flowbite-svelte reads on import: nothing
// matches.
polyfill(
  window,
  "matchMedia",
  (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList,
);

// Nor <dialog>'s modal methods, which flowbite-svelte's Modal calls.
function openDialog(this: HTMLDialogElement): void {
  this.open = true;
}

function closeDialog(this: HTMLDialogElement): void {
  this.open = false;
  this.dispatchEvent(new Event("close"));
}

polyfill(HTMLDialogElement.prototype, "showModal", openDialog);
polyfill(HTMLDialogElement.prototype, "show", openDialog);
polyfill(HTMLDialogElement.prototype, "close", closeDialog);

// Nor the Web Animations API, which Svelte's transitions use: every
// animation finishes at once.
polyfill(Element.prototype, "animate", () => {
  const animation = {
    onfinish: null as (() => void) | null,
    oncancel: null,
    currentTime: 0,
    playState: "finished",
    finished: Promise.resolve(),
    cancel: () => undefined,
    finish: () => undefined,
    pause: () => undefined,
    play: () => undefined,
    reverse: () => undefined,
  };
  queueMicrotask(() => animation.onfinish?.());

  return animation;
});
