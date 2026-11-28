# Prompts for custom concetration measurement
Gemini Neon: "i thought about idea, that some custom concetration measurements which not defined by standard would be sent via tvoc cluster with endpoint higher than 100, so to the my DB bridge in controller would send as param, not tvoc, if controller wouldnt recognize it, it would be still in other table id+endpoint connected to fixed labels, but that would be there even recognized"

Reusing a standard `ConcentrationMeasurement` cluster (like TVOC) to transport non-standard measurements is a practical workaround—it avoids writing custom manufacturer-specific clusters while keeping Matter's built-in reporting, units, and numeric measurement attributes. Backing it with a `(nodeId, endpoint) → FixedLabel` metadata table in your DB is also solid design.

The only fragile part is using **`endpoint >= 100` as the switch** in your controller.

### Why `FixedLabel` Should Drive the Logic Instead of `endpoint >= 100`

Since your controller already reads `FixedLabel` for every endpoint, you don't need a magic number rule:

* **Zero coupling to endpoint numbering:** If you ever add a Matter Bridge or a device that happens to allocate endpoints above 100 for standard sensors, a `>= 100` rule will misclassify them.
* **Self-describing payload:** A `FixedLabel` can tell your DB bridge *what* the custom parameter is (and its unit/scale if needed), rather than just "this isn't TVOC."
* **Still clean to organize:** You can still assign `number: 100 + i` on your device to keep logs readable, without your controller depending on it.

### Recommended Pattern

On the device, tag custom TVOC-transported endpoints with an explicit `FixedLabel` key (e.g., `param`):

```typescript
fixedLabel: {
    labelList: [
        { label: "name", value: "measurement101" },
        { label: "param", value: "nh3" }, // signals custom measurement
    ],
}

```

In your controller / DB bridge, route based on the label:

```typescript
const paramLabel = fixedLabels.find(l => l.label === "param")?.value;

if (paramLabel) {
    // Route TVOC numeric value as custom parameter (e.g., "nh3")
    saveCustomMeasurement(nodeId, endpointNumber, paramLabel, tvocValue);
} else {
    // Standard TVOC sensor
    saveStandardMeasurement(nodeId, endpointNumber, "tvoc", tvocValue);
}

```

If an unrecognized `param` arrives, your DB bridge can still store it generically under `(nodeId, endpointNumber)` linked to the `FixedLabel` table—nothing is lost, and adding support for a new gas later only requires a config/mapping update, not a firmware change.

### One Caveat to Keep in Mind

If you ever commission these devices into a third-party Matter controller (Home Assistant, Apple Home, Google Home), those platforms will display the custom endpoints as regular TVOC sensors. If this stays inside your own `Pi4Bridge` ecosystem, that won't matter.

Gemini Neon "i think about computing efficiency of these commands const state = endpoint.maybeStateOf(FixedLabelBehavior);
        const labelList = state?.labelList;
if it is immediate and it can be reused in every telemetry publish (or at least at every tvoc) at massive load, i would like to use it, i would like some key value parameter which could improve performance, for example custom = 1"

`endpoint.maybeStateOf(FixedLabelBehavior)` is synchronous and purely in-memory (zero network I/O), so it is immediate. However, under massive telemetry load on a Raspberry Pi 4, calling it and scanning `labelList` on every publish is wasted CPU.

Because `FixedLabel` is **read-only and static** per the Matter spec, it never changes at runtime. Instead of adding a `custom = 1` flag (which still forces an array scan and slightly increases payload size), resolve the label **once** and cache the result in a `WeakMap<Endpoint, TvocRoute>`.

### Zero-Overhead Telemetry Routing (`WeakMap` Cache)

```typescript
import type { Endpoint } from "@matter/main";
import { FixedLabelBehavior } from "@matter/main/behaviors/fixed-label";

interface TvocRoute {
    isCustom: boolean;
    paramName: string; // e.g. "nh3" for custom, "tvoc" for standard
}

// WeakMap automatically frees memory if a ClientNode/Endpoint is removed
const tvocRouteCache = new WeakMap<Endpoint, TvocRoute>();

function getTvocRoute(endpoint: Endpoint): TvocRoute {
    const cached = tvocRouteCache.get(endpoint);
    if (cached) {
        return cached;
    }

    const labelList = endpoint.maybeStateOf(FixedLabelBehavior)?.labelList;
    const param = labelList?.find(l => l.label === "param")?.value;

    const route: TvocRoute = param
        ? { isCustom: true, paramName: param }
        : { isCustom: false, paramName: "tvoc" };

    tvocRouteCache.set(endpoint, route);
    return route;
}

```

### Hot Path (Every Telemetry Publish)

```typescript
function onTvocUpdate(nodeId: string, endpoint: Endpoint, value: number): void {
    const { isCustom, paramName } = getTvocRoute(endpoint);

    if (isCustom) {
        saveCustomMeasurement(nodeId, endpoint.number, paramName, value);
    } else {
        saveStandardMeasurement(nodeId, endpoint.number, "tvoc", value);
    }
}

```

### Why This Beats `custom = 1`

* **O(1) hot path:** After the very first message from an endpoint, `getTvocRoute(endpoint)` is a single `WeakMap` pointer lookup—no behavior lookup, no array iteration, and no string comparisons.
* **Less redundancy:** You don't need both `custom = 1` and `param = nh3` in `FixedLabel`. The presence of `param` already tells you it is custom and gives you the parameter name in one key.
* **No stale-cache risk:** `FixedLabel` cannot be mutated by the device at runtime, and if the node is recommissioned or reconnected with a new `Endpoint` instance, the `WeakMap` automatically computes a fresh entry.

Gemini Neon "but i dont want the param name, due to efficiency of db i would prefer only this decision: if tvoc, look if has custom in fixed label, if yes send value as param: value; else tvoc: value; "

Cache the resolved field key (`"param" | "tvoc"`) directly in a `WeakMap<Endpoint, "param" | "tvoc">`. After the first message from an endpoint, every telemetry publish is a single O(1) lookup with zero branching or label scanning.

```typescript
import type { Endpoint } from "@matter/main";
import { FixedLabelBehavior } from "@matter/main/behaviors/fixed-label";

const tvocFieldCache = new WeakMap<Endpoint, "param" | "tvoc">();

function getTvocField(endpoint: Endpoint): "param" | "tvoc" {
    const cached = tvocFieldCache.get(endpoint);
    if (cached !== undefined) {
        return cached;
    }

    const labelList = endpoint.maybeStateOf(FixedLabelBehavior)?.labelList;
    const isCustom = labelList?.some(l => l.label === "custom" && l.value === "1") ?? false;
    const field = isCustom ? "param" : "tvoc";

    tvocFieldCache.set(endpoint, field);
    return field;
}

```

### Hot Path

```typescript
function onTvocUpdate(nodeId: string, endpoint: Endpoint, value: number): void {
    const field = getTvocField(endpoint); // "param" or "tvoc"
    publishTelemetry(nodeId, endpoint.number, { [field]: value });
}

```

If you only care about the presence of the `"custom"` key regardless of its value, simplify the check to `labelList?.some(l => l.label === "custom") ?? false`.

