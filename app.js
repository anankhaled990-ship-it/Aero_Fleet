"use strict";

const MAX_DRONES = 50;
const MAX_PACKAGES = 100;
const SAMPLE_STATE = {
  drones: [
    { id: 1, battery: 100, maxPayload: 5, available: true },
    { id: 2, battery: 50, maxPayload: 10, available: true },
    { id: 3, battery: 20, maxPayload: 2, available: true }
  ],
  packages: [
    { id: 101, destination: "Hospital", x: 10, y: 10, weight: 3, priority: 2, delivered: false },
    { id: 102, destination: "Airport", x: 30, y: 40, weight: 4, priority: 1, delivered: false },
    { id: 103, destination: "Warehouse", x: 5, y: 5, weight: 8, priority: 3, delivered: false }
  ]
};

const state = {
  drones: [],
  packages: [],
  queue: [],
  log: []
};

const API_URL = "http://127.0.0.1:8081";

const elements = {
  availableDrones: document.querySelector("#available-drones"),
  clock: document.querySelector("#clock"),
  deliveredPackages: document.querySelector("#delivered-packages"),
  dispatchButton: document.querySelector("#dispatch-button"),
  droneForm: document.querySelector("#drone-form"),
  eventLog: document.querySelector("#event-log"),
  fleetList: document.querySelector("#fleet-list"),
  fleetSize: document.querySelector("#fleet-size"),
  averageBattery: document.querySelector("#average-battery"),
  highestUrgency: document.querySelector("#highest-urgency"),
  logClock: document.querySelector("#log-clock"),
  packageForm: document.querySelector("#package-form"),
  priorityBreakdown: document.querySelector("#priority-breakdown"),
  queueList: document.querySelector("#queue-list"),
  queueSize: document.querySelector("#queue-size"),
  queuedPackages: document.querySelector("#queued-packages"),
  queuedWeight: document.querySelector("#queued-weight"),
  analyticsPackageCount: document.querySelector("#analytics-package-count"),
  source: document.querySelector("#state-source"),
  totalDrones: document.querySelector("#total-drones")
};

let dispatchFeedbackTimer;

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isDrone(value) {
  return value && Number.isInteger(value.id)
    && isFiniteNumber(value.battery)
    && isFiniteNumber(value.maxPayload)
    && typeof value.available === "boolean";
}

function isPackage(value) {
  return value && Number.isInteger(value.id)
    && typeof value.destination === "string"
    && isFiniteNumber(value.x)
    && isFiniteNumber(value.y)
    && isFiniteNumber(value.weight)
    && Number.isInteger(value.priority)
    && typeof value.delivered === "boolean";
}

function normalizeState(data) {
  if (!data || !Array.isArray(data.drones) || !Array.isArray(data.packages)
      || !data.drones.every(isDrone) || !data.packages.every(isPackage)) {
    throw new Error("The C++ backend returned an invalid state.");
  }

  const drones = data.drones.map(({ id, battery, maxPayload, available }) => ({
    id, battery, maxPayload, available
  }));
  const packages = data.packages.map(({ id, destination, x, y, weight, priority, delivered }) => ({
    id, destination, x, y, weight, priority, delivered
  }));
  return { drones, packages };
}

function comparePriority(first, second) {
  return first.priority - second.priority;
}

function compareDroneBattery(first, second) {
  return second.battery - first.battery;
}

function getBatteryNeeded(pkg) {
  return Math.sqrt(pkg.x * pkg.x + pkg.y * pkg.y) * 2;
}

function findEligibleDrone(pkg) {
  const batteryNeeded = getBatteryNeeded(pkg);
  return state.drones.reduce((best, drone) => {
    if (!drone.available || drone.maxPayload < pkg.weight || drone.battery < batteryNeeded) {
      return best;
    }
    return best === null || drone.battery > best.battery ? drone : best;
  }, null);
}

function getDispatchBlockReason(pkg) {
  const available = state.drones.filter((drone) => drone.available);
  if (available.length === 0) {
    return "No available drone.";
  }

  const payloadCapable = available.filter((drone) => drone.maxPayload >= pkg.weight);
  if (payloadCapable.length === 0) {
    return `No available drone can carry ${formatNumber(pkg.weight)} kg.`;
  }

  const batteryNeeded = getBatteryNeeded(pkg);
  if (payloadCapable.every((drone) => drone.battery < batteryNeeded)) {
    return `No payload-capable drone has enough battery (${formatNumber(batteryNeeded)}% required).`;
  }

  return "Available drones do not meet the payload and battery requirements.";
}

function heapPush(pkg) {
  state.queue.push(pkg);
  let index = state.queue.length - 1;

  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (state.queue[index].priority >= state.queue[parent].priority) break;
    [state.queue[index], state.queue[parent]] = [state.queue[parent], state.queue[index]];
    index = parent;
  }
}

function heapPop() {
  if (state.queue.length === 0) return null;

  const top = state.queue[0];
  const last = state.queue.pop();
  if (state.queue.length > 0) {
    state.queue[0] = last;
    let index = 0;
    while (2 * index + 1 < state.queue.length) {
      const left = 2 * index + 1;
      const right = left + 1;
      let smallest = index;
      if (state.queue[left].priority < state.queue[smallest].priority) smallest = left;
      if (right < state.queue.length && state.queue[right].priority < state.queue[smallest].priority) smallest = right;
      if (smallest === index) break;
      [state.queue[index], state.queue[smallest]] = [state.queue[smallest], state.queue[index]];
      index = smallest;
    }
  }
  return top;
}

function loadState(data) {
  const normalized = normalizeState(data);
  state.drones = normalized.drones;
  state.packages = normalized.packages;
  state.queue = [];
  state.packages.filter((pkg) => !pkg.delivered).forEach(heapPush);
  render();
}

function sortedQueue() {
  return [...state.queue].sort(comparePriority);
}

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, "");
}

function formatTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour12: false });
}

function setSource(label, status) {
  elements.source.textContent = label;
  elements.source.dataset.state = status;
}

async function requestBackend(path, fields) {
  const options = fields ? {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString()
  } : {};
  const response = await fetch(`${API_URL}${path}`, options);
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.message || `Backend returned HTTP ${response.status}.`);
  }
  return result;
}

function appendLog(message, type = "success", detail = "") {
  state.log.unshift({ message, type, detail, time: formatTime() });
  state.log = state.log.slice(0, 60);
  renderLog();
}

function createEmptyState(title, subtitle) {
  const wrapper = document.createElement("div");
  wrapper.className = "empty-state";
  const heading = document.createElement("strong");
  heading.textContent = title;
  const note = document.createElement("span");
  note.textContent = subtitle;
  wrapper.append(heading, note);
  return wrapper;
}

function renderMetrics() {
  elements.totalDrones.textContent = state.drones.length;
  elements.availableDrones.textContent = state.drones.filter((drone) => drone.available).length;
  elements.queuedPackages.textContent = state.queue.length;
  elements.deliveredPackages.textContent = state.packages.filter((pkg) => pkg.delivered).length;
}

function renderAnalytics() {
  const queuedPackages = state.queue;
  const totalBattery = state.drones.reduce((total, drone) => total + drone.battery, 0);
  const totalWeight = queuedPackages.reduce((total, pkg) => total + pkg.weight, 0);
  const averageBattery = state.drones.length === 0 ? null : totalBattery / state.drones.length;
  const highestPriority = queuedPackages.reduce(
    (highest, pkg) => Math.min(highest, pkg.priority),
    Infinity
  );

  elements.averageBattery.textContent = averageBattery === null ? "--" : `${formatNumber(averageBattery)}%`;
  elements.queuedWeight.innerHTML = `${formatNumber(totalWeight)} <small>KG</small>`;
  elements.highestUrgency.textContent = Number.isFinite(highestPriority) ? `P${highestPriority}` : "--";
  elements.analyticsPackageCount.textContent = `${queuedPackages.length} ${queuedPackages.length === 1 ? "PACKAGE" : "PACKAGES"}`;
  elements.priorityBreakdown.replaceChildren();

  const priorityGroups = [
    { label: "P1 / CRITICAL", count: queuedPackages.filter((pkg) => pkg.priority === 1).length, tone: "critical" },
    { label: "P2 / HIGH", count: queuedPackages.filter((pkg) => pkg.priority === 2).length, tone: "high" },
    { label: "P3+ / STANDARD", count: queuedPackages.filter((pkg) => pkg.priority >= 3).length, tone: "standard" }
  ];

  priorityGroups.forEach((group) => {
    const row = document.createElement("div");
    row.className = "priority-breakdown-row";
    const label = document.createElement("span");
    label.className = "priority-breakdown-label";
    label.textContent = group.label;
    const track = document.createElement("span");
    track.className = "priority-breakdown-track";
    const fill = document.createElement("span");
    fill.className = `priority-breakdown-fill ${group.tone}`;
    fill.style.width = queuedPackages.length === 0 ? "0%" : `${group.count / queuedPackages.length * 100}%`;
    track.append(fill);
    const count = document.createElement("span");
    count.className = "priority-breakdown-count";
    count.textContent = String(group.count);
    row.append(label, track, count);
    elements.priorityBreakdown.append(row);
  });
}

function renderQueue() {
  const packages = sortedQueue();
  elements.queueSize.textContent = `${String(packages.length).padStart(2, "0")} PACKAGES`;
  elements.queueList.replaceChildren();

  if (packages.length === 0) {
    elements.queueList.append(createEmptyState("Queue is clear", "NO PACKAGES AWAITING DISPATCH"));
    return;
  }

  packages.forEach((pkg, index) => {
    const row = document.createElement("article");
    row.className = `queue-item${index === 0 ? " next-item" : ""}`;

    const main = document.createElement("div");
    main.className = "package-main";
    const id = document.createElement("span");
    id.className = "package-id-mark";
    id.textContent = `#${pkg.id}`;

    const copy = document.createElement("div");
    copy.className = "package-copy";
    const nameRow = document.createElement("div");
    nameRow.className = "package-name-row";
    const name = document.createElement("span");
    name.className = "package-name";
    name.textContent = pkg.destination || "(no destination)";
    name.title = pkg.destination;
    nameRow.append(name);
    if (index === 0) {
      const badge = document.createElement("span");
      badge.className = "next-badge";
      badge.textContent = "NEXT IN HEAP";
      nameRow.append(badge);
    }
    const coords = document.createElement("div");
    coords.className = "coordinates";
    coords.innerHTML = `<span>(</span>${formatNumber(pkg.x)}<span>,</span> ${formatNumber(pkg.y)}<span>)</span>`;
    copy.append(nameRow, coords);
    if (index === 0 && !findEligibleDrone(pkg)) {
      const waitingReason = document.createElement("div");
      waitingReason.className = "waiting-reason";
      waitingReason.textContent = `WAITING: ${getDispatchBlockReason(pkg)}`;
      copy.append(waitingReason);
    }
    main.append(id, copy);

    const priority = document.createElement("span");
    priority.className = `priority-pill${pkg.priority === 1 ? " priority-1" : pkg.priority === 2 ? " priority-2" : ""}`;
    priority.textContent = pkg.priority === 1 ? "P1" : `P${pkg.priority}`;

    const weight = document.createElement("span");
    weight.className = "weight-cell";
    weight.innerHTML = `${formatNumber(pkg.weight)}<small>KG</small>`;

    const batteryNeeded = document.createElement("span");
    batteryNeeded.className = "battery-needed-cell";
    batteryNeeded.innerHTML = `${formatNumber(getBatteryNeeded(pkg))}<small>%</small>`;
    row.append(main, priority, weight, batteryNeeded);
    elements.queueList.append(row);
  });
}

function renderFleet() {
  elements.fleetSize.textContent = `${String(state.drones.length).padStart(2, "0")} UNITS`;
  elements.fleetList.replaceChildren();

  if (state.drones.length === 0) {
    elements.fleetList.append(createEmptyState("No drones registered", "ADD A DRONE TO THE FLEET"));
    return;
  }

  [...state.drones]
    .sort(compareDroneBattery)
    .forEach((drone) => {
      const row = document.createElement("article");
      row.className = "fleet-row";
      const idWrap = document.createElement("div");
      idWrap.className = "drone-id-wrap";
      const id = document.createElement("span");
      id.className = "drone-id";
      id.textContent = `DRONE-${drone.id}`;
      const status = document.createElement("span");
      status.className = `status-pill${drone.available ? "" : " busy"}`;
      status.textContent = drone.available ? "AVAILABLE" : "BUSY";
      idWrap.append(id, status);

      const battery = document.createElement("div");
      battery.className = "battery-wrap";
      const batteryClass = drone.battery <= 25 ? "low" : drone.battery <= 50 ? "medium" : "";
      const batteryTop = document.createElement("div");
      batteryTop.className = "battery-top";
      const label = document.createElement("span");
      label.className = "battery-label";
      label.textContent = "BATTERY";
      const value = document.createElement("span");
      value.className = `battery-value${batteryClass ? ` ${batteryClass}` : ""}`;
      value.textContent = `${formatNumber(drone.battery)}%`;
      batteryTop.append(label, value);

      const track = document.createElement("div");
      track.className = "battery-track";
      track.setAttribute("role", "meter");
      track.setAttribute("aria-label", `Drone ${drone.id} battery`);
      track.setAttribute("aria-valuemin", "0");
      track.setAttribute("aria-valuemax", "100");
      track.setAttribute("aria-valuenow", String(drone.battery));
      const fill = document.createElement("div");
      fill.className = `battery-fill${batteryClass ? ` ${batteryClass}` : ""}`;
      fill.style.width = `${Math.max(0, Math.min(100, drone.battery))}%`;
      track.append(fill);
      const payload = document.createElement("div");
      payload.className = "payload-label";
      payload.innerHTML = `MAX PAYLOAD <strong>${formatNumber(drone.maxPayload)} KG</strong>`;
      const rechargeControl = document.createElement("div");
      rechargeControl.className = "recharge-control";
      const rechargeLabel = document.createElement("span");
      rechargeLabel.className = "recharge-label";
      rechargeLabel.textContent = "RECHARGE STATION";
      const rechargeButton = document.createElement("button");
      rechargeButton.className = "recharge-button";
      rechargeButton.type = "button";
      rechargeButton.textContent = drone.battery >= 100 && drone.available ? "CHARGED" : "RECHARGE";
      rechargeButton.disabled = drone.battery >= 100 && drone.available;
      rechargeButton.setAttribute("aria-label", `Recharge drone ${drone.id}`);
      rechargeButton.addEventListener("click", () => rechargeDrone(drone));
      rechargeControl.append(rechargeLabel, rechargeButton);
      battery.append(batteryTop, track, payload, rechargeControl);
      row.append(idWrap, battery);
      elements.fleetList.append(row);
    });
}

function renderLog() {
  elements.eventLog.replaceChildren();
  if (state.log.length === 0) {
    elements.eventLog.append(createEmptyState("No activity yet", "DISPATCH AND INTAKE EVENTS WILL APPEAR HERE"));
    return;
  }

  state.log.forEach((entry) => {
    const row = document.createElement("div");
    row.className = `log-entry ${entry.type}`;
    const time = document.createElement("span");
    time.className = "log-time";
    time.textContent = entry.time;
    const prefix = document.createElement("span");
    prefix.className = "log-prefix";
    prefix.textContent = ">";
    const message = document.createElement("span");
    message.className = "log-message";
    message.textContent = entry.message;
    if (entry.detail) {
      const detail = document.createElement("span");
      detail.className = "log-detail";
      detail.textContent = entry.detail;
      message.append(detail);
    }
    row.append(time, prefix, message);
    elements.eventLog.append(row);
  });
  elements.eventLog.scrollTop = 0;
}

function showDispatchFeedback(result) {
  clearTimeout(dispatchFeedbackTimer);
  elements.dispatchButton.classList.remove("feedback-success", "feedback-rejected");
  elements.dispatchButton.classList.add(result === "success" ? "feedback-success" : "feedback-rejected");
  dispatchFeedbackTimer = window.setTimeout(() => {
    elements.dispatchButton.classList.remove("feedback-success", "feedback-rejected");
  }, 650);
}

function render() {
  renderMetrics();
  renderAnalytics();
  renderQueue();
  renderFleet();
}

async function dispatchNext() {
  if (state.queue.length === 0) {
    showDispatchFeedback("rejected");
    appendLog("No packages waiting.", "warning");
    return;
  }

  const pkg = state.queue[0];
  const batteryNeeded = getBatteryNeeded(pkg);
  const eligible = findEligibleDrone(pkg);

  if (!eligible) {
    showDispatchFeedback("rejected");
    const reason = getDispatchBlockReason(pkg);
    appendLog(
      `No available drone can take package ${pkg.id} right now. It stays in the queue.`,
      "warning",
      reason
    );
    return;
  }

  try {
    await requestBackend("/api/dispatch", {});
  } catch (error) {
    showDispatchFeedback("rejected");
    appendLog("Backend request failed; nothing was dispatched.", "error", error.message);
    return;
  }

  showDispatchFeedback("success");
  heapPop();
  pkg.delivered = true;
  eligible.battery -= batteryNeeded;
  eligible.available = false;
  appendLog(
    `Drone ${eligible.id} is delivering package ${pkg.id} to ${pkg.destination} (battery left: ${formatNumber(eligible.battery)})`,
    "success",
    `Package ${pkg.id} removed from the priority queue.`
  );
  render();
}

async function rechargeDrone(drone) {
  try {
    await requestBackend("/api/recharge", { id: String(drone.id) });
  } catch (error) {
    appendLog(error.message, "error");
    return;
  }

  drone.battery = 100;
  drone.available = true;
  appendLog(
    `Drone ${drone.id} recharged at the station.`,
    "success",
    "Battery restored to 100%; drone is available."
  );
  render();
}

function readFormNumber(formData, name) {
  return Number(formData.get(name));
}

async function addDrone(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const drone = {
    id: readFormNumber(formData, "id"),
    battery: readFormNumber(formData, "battery"),
    maxPayload: readFormNumber(formData, "maxPayload"),
    available: true
  };

  if (!Number.isInteger(drone.id)) {
    appendLog(`Drone ${formData.get("id")} rejected: id must be an integer.`, "error");
  } else if (drone.battery < 0 || drone.battery > 100) {
    appendLog(`Drone ${drone.id} rejected: battery must be between 0 and 100`, "error");
  } else if (drone.maxPayload <= 0) {
    appendLog(`Drone ${drone.id} rejected: max payload must be greater than 0`, "error");
  } else if (state.drones.length === MAX_DRONES) {
    appendLog(`Fleet is full, cannot add drone ${drone.id}`, "error");
  } else {
    try {
      await requestBackend("/api/drone", drone);
      state.drones.push(drone);
      appendLog(`Added drone ${drone.id}`);
      form.reset();
      render();
    } catch (error) {
      appendLog(error.message, "error");
    }
  }
}

async function addPackage(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const pkg = {
    id: readFormNumber(formData, "id"),
    destination: String(formData.get("destination")).trim(),
    x: readFormNumber(formData, "x"),
    y: readFormNumber(formData, "y"),
    weight: readFormNumber(formData, "weight"),
    priority: readFormNumber(formData, "priority"),
    delivered: false
  };

  if (!Number.isInteger(pkg.id)) {
    appendLog(`Package ${formData.get("id")} rejected: id must be an integer.`, "error");
  } else if (pkg.weight <= 0) {
    appendLog(`Package ${pkg.id} rejected: weight must be greater than 0`, "error");
  } else if (!Number.isInteger(pkg.priority)) {
    appendLog(`Package ${pkg.id} rejected: priority must be an integer.`, "error");
  } else if (pkg.priority < 1) {
    appendLog(`Package ${pkg.id} rejected: priority must be 1 or higher`, "error");
  } else if (state.queue.length === MAX_PACKAGES) {
    appendLog(`Queue is full, cannot add package ${pkg.id}`, "error");
  } else {
    try {
      await requestBackend("/api/package", pkg);
      state.packages.push(pkg);
      heapPush(pkg);
      appendLog(`Added package ${pkg.id} (priority ${pkg.priority})`);
      form.reset();
      render();
    } catch (error) {
      appendLog(error.message, "error");
    }
  }
}

async function connectToBackend() {
  try {
    await requestBackend("/api/reset", {});
    setSource("C++ BACKEND", "loaded");
    appendLog("Connected to the C++ backend.", "info");
  } catch (error) {
    setSource("BACKEND OFFLINE", "error");
    appendLog("Could not connect to the C++ backend.", "error", error.message);
  }
}

function updateClock() {
  const time = formatTime();
  elements.clock.textContent = time;
  elements.logClock.textContent = time;
}

elements.dispatchButton.addEventListener("click", dispatchNext);
elements.droneForm.addEventListener("submit", addDrone);
elements.packageForm.addEventListener("submit", addPackage);
document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.repeat && !event.target.matches("input, button")) {
    event.preventDefault();
    dispatchNext();
  }
});

loadState(SAMPLE_STATE);
setSource("LOADING STATE", "");
updateClock();
window.setInterval(updateClock, 1000);
connectToBackend();
