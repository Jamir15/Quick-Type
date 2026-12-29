const DURATION_SECONDS = 30;
const WORDS = [
  "time", "small", "bright", "quiet", "window", "simple", "words", "today",
  "quick", "focus", "light", "paper", "green", "little", "water", "music",
  "clear", "world", "happy", "place", "write", "think", "space", "sound",
  "story", "kind", "move", "learn", "fresh", "point", "dream", "open"
];

const card = document.querySelector("#test-card");
const menuScreen = document.querySelector("#menu-screen");
const playButton = document.querySelector("#play-button");
const displayButton = document.querySelector("#display-button");
const displayScreen = document.querySelector("#display-screen");
const testBackButton = document.querySelector("#test-back-button");
const clockPeriod = document.querySelector("#clock-period");
const clockHours = document.querySelector("#clock-hours");
const clockMinutes = document.querySelector("#clock-minutes");
const typingArea = document.querySelector("#typing-area");
const timerDisplay = document.querySelector("#timer");
const results = document.querySelector("#results");
const wpmDisplay = document.querySelector("#wpm");
const accuracyDisplay = document.querySelector("#accuracy");
const hint = document.querySelector("#hint");

let target = "";
let position = 0;
let wordStartPosition = 0;
let correctCharacters = 0;
let startedAt = null;
let timerId = null;
let finished = false;
let networkClockActive = false;
let networkClockTimerId = null;
let networkSyncIntervalId = null;
let networkSyncController = null;
let networkTimeEpoch = null;
let networkTimeMonotonic = null;
let networkTimeFailed = false;

function makeTarget() {
  const words = [];
  while (words.join(" ").length < 360) {
    words.push(WORDS[Math.floor(Math.random() * WORDS.length)]);
  }
  return words.join(" ");
}

function renderText() {
  typingArea.replaceChildren();
  for (let index = 0; index < target.length; index += 1) {
    const character = document.createElement("span");
    character.textContent = target[index];
    if (index < position) {
      character.className = typedCharacters[index] ? "correct" : "incorrect";
    } else if (index === position) {
      character.className = "current";
    }
    typingArea.append(character);
  }
  const current = typingArea.querySelector(".current");
  if (current) {
    current.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

let typedCharacters = [];

function finishTest() {
  if (finished) return;
  finished = true;
  clearInterval(timerId);
  timerDisplay.textContent = "0";
  const elapsedMinutes = DURATION_SECONDS / 60;
  wpmDisplay.textContent = String(Math.round(correctCharacters / 5 / elapsedMinutes));
  const accuracy = position === 0 ? 0 : Math.round((correctCharacters / position) * 100);
  accuracyDisplay.textContent = `${accuracy}%`;
  results.hidden = false;
  hint.textContent = "Press Space for a new test";
}

function startTest() {
  if (startedAt !== null || finished) return;
  startedAt = Date.now();
  hint.textContent = "Type the words";
  timerId = window.setInterval(() => {
    const remaining = Math.max(0, DURATION_SECONDS - Math.floor((Date.now() - startedAt) / 1000));
    timerDisplay.textContent = String(remaining);
    if (remaining === 0) finishTest();
  }, 100);
}

function resetTest() {
  clearInterval(timerId);
  target = makeTarget();
  position = 0;
  wordStartPosition = 0;
  correctCharacters = 0;
  typedCharacters = [];
  startedAt = null;
  timerId = null;
  finished = false;
  timerDisplay.textContent = String(DURATION_SECONDS);
  results.hidden = true;
  hint.textContent = "Type any letter to begin";
  renderText();
  card.focus();
}

function beginTest() {
  menuScreen.hidden = true;
  card.hidden = false;
  resetTest();
}

function returnToMenu() {
  window.clearInterval(timerId);
  timerId = null;
  startedAt = null;
  finished = false;
  card.hidden = true;
  menuScreen.hidden = false;
}

function renderClock() {
  if (networkTimeEpoch === null || networkTimeMonotonic === null) return;
  const currentTime = new Date(networkTimeEpoch + performance.now() - networkTimeMonotonic);
  const parts = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  }).formatToParts(currentTime);
  const hour = parts.find((part) => part.type === "hour");
  const minute = parts.find((part) => part.type === "minute");
  const period = parts.find((part) => part.type === "dayPeriod");
  if (!hour || !minute) return;
  renderDigitGroup(clockHours, hour.value);
  renderDigitGroup(clockMinutes, minute.value.padStart(2, "0"));
  clockPeriod.textContent = period ? period.value.toUpperCase() : "";
}

function renderDigitGroup(group, value) {
  const digits = Array.from(value);
  const tiles = Array.from(group.children);
  digits.forEach((digit, index) => {
    let tile = tiles[index];
    if (!tile) {
      tile = document.createElement("span");
      tile.className = "time-tile";
      group.append(tile);
    }
    if (tile.textContent !== digit) {
      tile.textContent = digit;
      tile.classList.remove("flip");
      void tile.offsetWidth;
      tile.classList.add("flip");
    }
  });
  while (group.children.length > digits.length) {
    group.lastElementChild.remove();
  }
}

async function fetchNetworkTime(url) {
  const controller = new AbortController();
  networkSyncController = controller;
  const timeoutId = window.setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Network time request failed (${response.status}).`);
    }
    return await response.json();
  } finally {
    window.clearTimeout(timeoutId);
    if (networkSyncController === controller) networkSyncController = null;
  }
}

async function syncNetworkTime() {
  if (!networkClockActive || networkSyncController) return;

  try {
    let epoch;
    try {
      const data = await fetchNetworkTime(
        "https://www.timeapi.io/api/Time/current/zone?timeZone=Etc/UTC"
      );
      const components = [
        data.year, data.month, data.day, data.hour,
        data.minute, data.seconds, data.milliSeconds
      ];
      if (!components.every(Number.isInteger)) {
        throw new Error("Primary network time response was invalid.");
      }
      epoch = Date.UTC(
        data.year, data.month - 1, data.day,
        data.hour, data.minute, data.seconds, data.milliSeconds
      );
    } catch (primaryError) {
      if (!networkClockActive) return;
      console.warn("Primary network time service unavailable; trying backup.", primaryError);
      const backupData = await fetchNetworkTime(
        "https://time.now/developer/api/timezone/Etc/UTC"
      );
      if (typeof backupData.datetime !== "string") {
        throw new Error("Backup network time response was invalid.");
      }
      epoch = Date.parse(backupData.datetime);
      if (!Number.isFinite(epoch)) {
        throw new Error("Backup network time response was invalid.");
      }
    }

    if (!networkClockActive) return;
    networkTimeEpoch = epoch;
    networkTimeMonotonic = performance.now();
    networkTimeFailed = false;
    renderClock();
  } catch (error) {
    if (networkClockActive) {
      networkTimeFailed = true;
      console.error("Network clock synchronization failed.", error);
    }
  }
}

function openDisplay() {
  menuScreen.hidden = true;
  displayScreen.hidden = false;
  networkClockActive = true;
  networkTimeEpoch = null;
  networkTimeMonotonic = null;
  networkTimeFailed = false;
  clockHours.replaceChildren();
  clockMinutes.replaceChildren();
  clockPeriod.textContent = "";
  networkClockTimerId = window.setInterval(renderClock, 1000);
  networkSyncIntervalId = window.setInterval(syncNetworkTime, 300000);
  syncNetworkTime();
}

function closeDisplay() {
  networkClockActive = false;
  if (networkSyncController) networkSyncController.abort();
  networkSyncController = null;
  if (document.fullscreenElement === displayScreen) {
    document.exitFullscreen().catch((error) => {
      console.error("Could not exit fullscreen clock.", error);
    });
  }
  window.clearInterval(networkClockTimerId);
  window.clearInterval(networkSyncIntervalId);
  networkClockTimerId = null;
  networkSyncIntervalId = null;
  displayScreen.hidden = true;
  menuScreen.hidden = false;
}

async function toggleDisplayFullscreen() {
  try {
    if (document.fullscreenElement === displayScreen) {
      await document.exitFullscreen();
    } else {
      await displayScreen.requestFullscreen();
    }
  } catch (error) {
    console.error("Could not toggle fullscreen clock.", error);
  }
}

playButton.addEventListener("click", beginTest);
testBackButton.addEventListener("click", returnToMenu);
displayButton.addEventListener("click", openDisplay);

document.addEventListener("keydown", (event) => {
  if (!displayScreen.hidden && !event.ctrlKey && !event.metaKey && !event.altKey
      && event.key.toLowerCase() === "f") {
    event.preventDefault();
    toggleDisplayFullscreen();
    return;
  }

  if (!displayScreen.hidden && event.ctrlKey && event.key.toLowerCase() === "i") {
    event.preventDefault();
    if (networkTimeEpoch === null) {
      console.info(networkTimeFailed
        ? "[Quick Type] Network time is unavailable. Check the console for sync errors."
        : "[Quick Type] Network time is still syncing.");
    } else {
      const currentTime = new Date(networkTimeEpoch + performance.now() - networkTimeMonotonic);
      const localTime = new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit",
        hour12: true
      }).format(currentTime);
      console.info(`[Quick Type] Network-synchronized local time: ${localTime}`);
    }
    return;
  }

  if (event.key === "Escape") {
    if (!displayScreen.hidden) {
      event.preventDefault();
      closeDisplay();
      return;
    }
    if (menuScreen.hidden) {
      event.preventDefault();
      returnToMenu();
      return;
    }
  }

  if (!displayScreen.hidden) return;

  if (event.ctrlKey && event.key === "Backspace") {
    event.preventDefault();
    if (menuScreen.hidden && !finished) {
      for (let index = wordStartPosition; index < position; index += 1) {
        if (typedCharacters[index]) correctCharacters -= 1;
        delete typedCharacters[index];
      }
      position = wordStartPosition;
      renderText();
    }
    return;
  }

  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (!menuScreen.hidden) {
    if (event.code === "Space") {
      event.preventDefault();
      beginTest();
    }
    return;
  }

  if (finished) {
    if (event.code === "Space") {
      event.preventDefault();
      resetTest();
    }
    return;
  }

  if (event.key === "Backspace") {
    event.preventDefault();
    if (position > wordStartPosition && target[position - 1] !== " ") {
      position -= 1;
      if (typedCharacters[position]) correctCharacters -= 1;
      delete typedCharacters[position];
      renderText();
    }
    return;
  }

  if (event.key.length !== 1 && event.code !== "Space") return;
  event.preventDefault();
  const character = event.code === "Space" ? " " : event.key.toLowerCase();
  if (!/^[a-zA-Z ]$/.test(character) || position >= target.length) return;
  if (character === " " && startedAt === null) return;
  startTest();
  const isCorrect = character === target[position];
  if (isCorrect) correctCharacters += 1;
  typedCharacters[position] = isCorrect;
  position += 1;
  if (character === " ") wordStartPosition = position;
  renderText();
});

card.addEventListener("click", () => card.focus());
