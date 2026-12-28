import { plainMessage } from "./flow.js";

const NOTE = "Anyone with the link can watch for 24 hours.";
const STOPPED = "Sharing stopped. The link no longer works and the online copy is deleted.";
const PLAIN = {
  limit: "Today's compressed copies are used up, so this is the full-size video.",
  length: "Videos over 20 seconds are shared at full size.",
  unavailable: "Vidaio can't make a smaller copy right now, so this is the full-size video.",
};

// The Share button and its small panel. Nothing is uploaded until Share is pressed.
// els: wrap, toggle, panel, choices, retry, copy, open, stop, note, status.
export function createShare(els, { copyText, remove, doc = document }) {
  let make = null; // makes the online copy of the video on the page
  let shared = null;
  let busy = 0;
  let turn = 0; // goes up whenever a copy still being made is no longer wanted

  const say = (text) => { els.note.textContent = text; };

  function view({ choices = false, retry = false } = {}) {
    els.choices.hidden = !choices;
    els.retry.hidden = !retry;
  }

  function close({ refocus = false } = {}) {
    els.panel.hidden = true;
    els.toggle.setAttribute("aria-expanded", "false");
    if (refocus) els.toggle.focus();
  }

  function open() {
    els.panel.hidden = false;
    els.toggle.setAttribute("aria-expanded", "true");
    els.status.textContent = "";
    if (shared) els.copy.focus();
    else if (busy !== turn) start();
  }

  async function start() {
    const mine = ++turn;
    busy = mine;
    view();
    say("Getting ready");
    try {
      const made = await make((text) => { if (mine === turn) say(text); }, () => mine === turn);
      if (mine !== turn) {
        if (made?.file) remove(made.file).catch(() => {});
        return;
      }
      shared = { ...made, link: new URL(made.link, doc.baseURI).href };
      els.open.href = shared.link;
      els.stop.disabled = false;
      say(made.compressed ? NOTE : `${NOTE} ${PLAIN[made.why] || PLAIN.unavailable}`);
      view({ choices: true });
      if (els.panel.hidden) els.status.textContent = "Your link is ready. Press Share.";
      else els.copy.focus();
    } catch (err) {
      if (mine !== turn) return;
      say(plainMessage(err));
      view({ retry: true });
    } finally {
      if (busy === mine) busy = 0;
    }
  }

  function reset() {
    turn++;
    shared = null;
    close();
    view();
    els.open.removeAttribute("href");
    els.status.textContent = "";
  }

  function hide() {
    reset();
    make = null;
    els.wrap.hidden = true;
  }

  function offer(maker) {
    reset();
    make = maker;
    els.wrap.hidden = false;
  }

  els.toggle.addEventListener("click", () => (els.panel.hidden ? open() : close()));
  els.retry.addEventListener("click", start);

  doc.addEventListener("pointerdown", (e) => {
    if (!els.panel.hidden && !els.wrap.contains(e.target)) close();
  });

  els.wrap.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !els.panel.hidden) close({ refocus: true });
  });

  // Tabbing past the last choice closes the panel.
  els.wrap.addEventListener("focusout", (e) => {
    if (e.relatedTarget && !els.wrap.contains(e.relatedTarget)) close();
  });

  els.copy.addEventListener("click", async () => {
    try {
      await copyText(shared.link);
      say(`Link copied. ${NOTE}`);
    } catch {
      say("Your browser didn't allow copying. Press Open Video and copy its address.");
    }
  });

  els.stop.addEventListener("click", async () => {
    const stopping = shared;
    els.stop.disabled = true;
    say("Stopping");
    try {
      await remove(stopping.file);
    } catch (err) {
      if (shared !== stopping) return;
      els.stop.disabled = false;
      say(`Sharing couldn't be stopped. ${plainMessage(err)}`);
      return;
    }
    if (shared !== stopping) return;
    reset();
    els.status.textContent = STOPPED;
    els.toggle.focus();
  });

  return { offer, hide };
}
