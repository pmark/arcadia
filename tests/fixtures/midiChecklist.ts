/** The three-part MIDI checklist the zen-handoffs tests share: one instruction per part, with materials, a check, minutes and undo. */
export const MIDI_INSTRUCTIONS = [
  { text: "Connect the MIDI keyboard cable", materials: ["MIDI keyboard", "USB cable"], minutes: 2, check: "The keyboard powers on", undo: "Disconnect the cable" },
  { text: "Select the verified input", materials: ["MIDI Opener"], minutes: 3, check: "The input appears", undo: "Restore the previous input" },
  { text: "Listen to one test note", materials: ["Headphones"], minutes: 1, check: "The test note sounds", undo: "Stop playback" }
];
