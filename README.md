# Aero-Fleet Dispatch System

Aero-Fleet is a drone delivery simulation that demonstrates how a **priority queue** and a **drone fleet** manage package deliveries.

## Problem

The system has drones and packages waiting for delivery.

Each package has an ID, destination, `(x, y)` coordinates, weight, and priority.
The queue delivers the package with the smallest priority number first:

```text
P1 = highest urgency
P2 = high urgency
P3+ = standard urgency
```

Before dispatching, the system needs an available drone that can carry the package and has enough battery for the trip.

## Data Structures Used

### Priority Queue

`CustomPriorityQueue` in `PriorityQueue` is an array-based **min-heap**.

- The highest-priority package is stored at the root.
- `push()` adds a package and moves it upward.
- `peek()` returns the next package.
- `pop()` removes the package and restores heap order.
- It holds up to 100 packages.
- Lower priority numbers represent greater urgency.

The JavaScript dashboard implements the same heap behavior with `heapPush()` and `heapPop()` in `app.js`.

### Drone Array

`Drone` stores a drone's ID, battery, maximum payload, and availability. `fleetmanager` keeps up to 50 drones in an array.

### Package Structure

`Package` stores package ID, destination, coordinates, weight, priority, and delivered status.

## How Dispatch Works

The distance from the origin `(0, 0)` to the package is:

```text
distance = sqrt(x² + y²)
battery needed = distance × 2
```

The value is doubled for the trip out and back.

The fleet manager:

1. Reads the highest-priority package.
2. Checks available drones.
3. Removes drones that cannot carry the package.
4. Removes drones without enough battery.
5. Uses the eligible drone with the most battery.
6. Removes the package from the queue.
7. Subtracts the required battery and marks the drone busy.

If no drone is eligible, the package remains in the queue.

## Project Files

| File | Purpose |
| --- | --- |
| `main` | C++ example that creates the initial data and demonstrates dispatch |
| `api.cpp` | Local HTTP API that connects the dashboard to the C++ fleet manager |
| `Drone` | Drone data structure |
| `Package` | Package data structure |
| `PriorityQueue` | Min-heap implementation |
| `fleetmanager` | Fleet and dispatch management |
| `index.html` | Browser dashboard layout |
| `style.css` | Dashboard styling |
| `app.js` | Browser heap, dispatch logic, validation, and rendering |
| `.vscode/launch.json` | VS Code browser configuration |

## Run the Connected Dashboard

Build and start the C++ API from the project folder:

```bash
g++ -std=c++11 -x c++ api.cpp -o api.exe -lws2_32
.\api.exe
```

Keep the API running, then open `index.html` in your browser. The dashboard's
dispatch, drone, package, and recharge actions will call the C++ backend.

The dashboard includes queue and fleet views, registration forms, dispatch controls, recharge actions, analytics, and an event log.
