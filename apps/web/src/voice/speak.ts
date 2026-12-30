// Speech synthesis, and the one flag both recognisers read.
//
// While the shop's own reply is playing, the mic hears the speaker. Every engine drops what it
// hears during that window, so a reply is never billed as an order.

let speaking = false;
let current: SpeechSynthesisUtterance | null = null;
let speakTimer: ReturnType<typeof setTimeout> | undefined;

export const isSpeaking = () => speaking;

export function speak(text: string, lang = 'hi-IN', rate = 1) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  u.rate = rate;
  speaking = true;
  // Chrome sometimes never fires onend; without this limit the mic would stay deaf
  const over = () => {
    clearTimeout(speakTimer);
    speakTimer = setTimeout(() => (speaking = false), 300);
  };
  clearTimeout(speakTimer);
  speakTimer = setTimeout(over, 2000 + text.length * 120);
  u.onend = u.onerror = () => {
    if (current === u) over();
  };
  current = u;
  window.speechSynthesis.speak(u);
}
