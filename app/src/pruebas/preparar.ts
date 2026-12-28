import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// jsdom no trae estas piezas del navegador.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
HTMLMediaElement.prototype.play = vi.fn(async () => {});
HTMLMediaElement.prototype.pause = vi.fn();
URL.createObjectURL = vi.fn(() => "blob:prueba");
URL.revokeObjectURL = vi.fn();

afterEach(() => {
  cleanup();
  localStorage.clear();
});
