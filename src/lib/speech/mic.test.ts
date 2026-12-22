import { it } from "node:test";
import assert from "node:assert/strict";
import { startMic } from "./mic.ts";

it("releases microphone tracks when AudioContext construction fails", async () => {
  let stopped = 0;
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const contextDescriptor = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop: () => stopped++ }] }),
      },
    },
  });
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: class {
      constructor() {
        throw new Error("audio unavailable");
      }
    },
  });
  try {
    await assert.rejects(startMic({ onLevel() {}, onUtterance() {} }), /audio unavailable/);
    assert.equal(stopped, 1);
  } finally {
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    if (contextDescriptor) Object.defineProperty(globalThis, "AudioContext", contextDescriptor);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

it("closes context and tracks if microphone graph setup fails", async () => {
  let stopped = 0;
  let closed = 0;
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const contextDescriptor = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop: () => stopped++ }] }),
      },
    },
  });
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: class {
      state = "running";
      createMediaStreamSource() {
        throw new Error("graph failed");
      }
      async close() {
        closed++;
      }
    },
  });
  try {
    await assert.rejects(startMic({ onLevel() {}, onUtterance() {} }), /graph failed/);
    assert.equal(stopped, 1);
    assert.equal(closed, 1);
  } finally {
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    if (contextDescriptor) Object.defineProperty(globalThis, "AudioContext", contextDescriptor);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});
