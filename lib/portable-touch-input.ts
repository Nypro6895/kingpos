"use client";

export function dismissPortableKeyboard() {
  document.dispatchEvent(new Event("kingpos:hide-touch-keyboard"));
}
