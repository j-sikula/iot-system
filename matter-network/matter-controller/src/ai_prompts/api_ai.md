Gemini Neon Medium thinking "In matter.js create function which removes fabric from node, to be able to commission that device once again, add to web server new tab with list of all commissioned devices with statuses if online. If online add enable option to remove fabric (decommission device)" + api.ts file

Here is the updated `api.ts` with a `decommissionSensor` function, two new REST endpoints, and a tabbed UI to monitor commissioned devices and remove fabrics from online nodes.

### Key Additions

* **`decommissionSensor(serverNode, nodeIdStr)`**: Locates the `ClientNode` in `serverNode.peers` by its `NodeId`, verifies `peer.lifecycle.isOnline` is `true`, and calls `await peer.decommission()`. Under the hood, `decommission()` invokes `OperationalCredentials.removeFabric` on the remote device for this controller's fabric index (allowing the device to be commissioned again) and cleans up the peer from local storage.
* **`GET /api/devices`**: Enumerates `serverNode.peers`, reads each peer's `NodeId`, `lifecycle.isOnline` status, and optional `BasicInformationClient` metadata (`nodeLabel`, `productName`, `vendorName`), and returns them as JSON.
* **`DELETE /api/devices/:nodeId`**: Triggers `decommissionSensor` for the specified node. Returns `409 Conflict` if the node is offline or `404 Not Found` if it does not exist.
* **Tabbed Web UI**: Splits the page into **Commission Sensor** and **Commissioned Devices**. The devices tab displays a live status badge (**Online** / **Offline**) and enables the **Remove Fabric** button only when the device is online.

---

### Updated `api.ts`

```ts
import express from "express";
import { ServerNode } from "@matter/node";
import { ManualPairingCodeCodec, NodeId } from "@matter/main/types";
import { GeneralCommissioning } from "@matter/main/clusters";
import { FabricAuthority } from "@matter/protocol";
import { BasicInformationClient } from "@matter/node/behaviors";
import { unixTimestamp, publishToTopic } from "./mqttClient.js"; // adjust extension if needed

const THREAD_NETWORK_NAME = "OpenThread-049a"; // From `ot-ctl networkname`
const THREAD_DATASET_HEX = "0e080000000000010000000300001535060004001fffe002080a2824cc1be4eb7a0708fdc7f24f1fbf8ed505105b9a15554689dfcbdb820643dc41e7a9030f4f70656e5468726561642d303439610102049a041017f1751808313ae1bc9d5480ad5e97180c0402a0f7f8"; // From `ot-ctl dataset active -x`

// Extracted commissioning function
async function commissionSensor(serverNode: ServerNode, passcode: number, shortDiscriminator?: number) {
    if (shortDiscriminator === undefined) {
        throw new Error("Invalid pairing code: missing short discriminator.");
    }

    // Generate a custom Node ID for the new device, as based on the current timestamp and a random component it is unlikely to collide with existing Node IDs in the network.
    const customNodeId = (BigInt(Date.now()) << 21n) | BigInt(Math.floor(Math.random() * 0x200000));

    const peer = await serverNode.peers.commission({
        nodeId: NodeId(customNodeId),
        passcode: passcode,
        shortDiscriminator: shortDiscriminator,
        discoveryCapabilities: { ble: true, onIpNetwork: true },
        threadNetwork: {
            networkName: THREAD_NETWORK_NAME,
            operationalDataset: THREAD_DATASET_HEX
        },
        regulatoryLocation: GeneralCommissioning.RegulatoryLocationType.IndoorOutdoor,
        regulatoryCountryCode: "XX",
        autoSubscribe: true
    });

    const fabricAuthority = await serverNode.env.load(FabricAuthority);
    const fabric = await fabricAuthority.defaultFabric({ adminFabricLabel: "IEQ Pi Bridge" });

    // 1. Compressed Fabric ID (8-byte Uint8Array -> 16-char hex string)
    const globalFabricId = fabric.config.globalId;
    const nodeId = peer.state.commissioning.peerAddress?.nodeId;

    return { nodeUUID: nodeId, fabricUUID: globalFabricId };
}

// Removes this controller's fabric from an online node and deletes it from serverNode.peers
async function decommissionSensor(serverNode: ServerNode, nodeIdStr: string) {
    let targetNodeId: NodeId;
    try {
        targetNodeId = NodeId(BigInt(nodeIdStr));
    } catch {
        throw Object.assign(new Error(`Invalid Node ID: ${nodeIdStr}`), { statusCode: 400 });
    }

    let targetPeer;
    for (const peer of serverNode.peers) {
        if (peer.state.commissioning.peerAddress?.nodeId === targetNodeId) {
            targetPeer = peer;
            break;
        }
    }

    if (!targetPeer) {
        throw Object.assign(new Error(`Node ${nodeIdStr} not found.`), { statusCode: 404 });
    }

    if (!targetPeer.lifecycle.isOnline) {
        throw Object.assign(
            new Error(`Node ${nodeIdStr} is offline. Device must be online to remove its fabric.`),
            { statusCode: 409 }
        );
    }

    // Sends OperationalCredentials.removeFabric to the device and removes the peer locally
    await targetPeer.decommission();

    return { nodeId: targetNodeId.toString() };
}

export function startWebServer(serverNode: ServerNode, port: number = 3000) {
    const app = express();
    app.use(express.json());

    // GET Endpoint: Serves the HTML frontend with tabs for Commissioning and Commissioned Devices
    app.get("/", (req, res) => {
        res.send(`
            <!DOCTYPE html>
            <html lang="en">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>IEQ Matter Bridge</title>
                <style>
                    body { font-family: system-ui, sans-serif; max-width: 800px; margin: 2rem auto; padding: 0 1rem; color: #222; }
                    .tabs { display: flex; gap: 0.5rem; border-bottom: 2px solid #dee2e6; margin-bottom: 1.5rem; }
                    .tab-btn { padding: 0.65rem 1.25rem; background: none; border: none; border-bottom: 3px solid transparent; cursor: pointer; font-size: 1rem; color: #555; margin-bottom: -2px; }
                    .tab-btn.active { color: #007bff; border-bottom-color: #007bff; font-weight: 600; }
                    .tab-content { display: none; }
                    .tab-content.active { display: block; }
                    input { display: block; width: 100%; box-sizing: border-box; margin-bottom: 1rem; padding: 0.5rem; border: 1px solid #ccc; border-radius: 4px; }
                    button.primary { padding: 0.75rem 1.5rem; background: #007bff; color: white; border: none; border-radius: 4px; cursor: pointer; }
                    button.primary:disabled { background: #ccc; cursor: not-allowed; }
                    button.danger { padding: 0.45rem 0.85rem; background: #dc3545; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 0.875rem; }
                    button.danger:disabled { background: #e2e6ea; color: #868e96; cursor: not-allowed; }
                    button.secondary { padding: 0.45rem 0.9rem; background: #6c757d; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 0.875rem; }
                    .status-box { margin-top: 1rem; padding: 1rem; border-radius: 4px; display: none; }
                    .success { background: #d4edda; color: #155724; }
                    .error { background: #f8d7da; color: #721c24; }
                    .devices-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; }
                    table { width: 100%; border-collapse: collapse; margin-top: 0.5rem; }
                    th, td { text-align: left; padding: 0.75rem; border-bottom: 1px solid #dee2e6; }
                    th { background: #f8f9fa; font-weight: 600; }
                    .badge { display: inline-block; padding: 0.25rem 0.6rem; border-radius: 12px; font-size: 0.8rem; font-weight: 600; }
                    .badge-online { background: #d4edda; color: #155724; }
                    .badge-offline { background: #e2e6ea; color: #495057; }
                    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.85rem; }
                    .muted { color: #6c757d; font-size: 0.85rem; }
                </style>
            </head>
            <body>
                <h1>IEQ Matter Bridge</h1>

                <div class="tabs">
                    <button class="tab-btn active" data-tab="commissionTab">Commission Sensor</button>
                    <button class="tab-btn" data-tab="devicesTab">Commissioned Devices</button>
                </div>

                <!-- Tab 1: Commission New Sensor -->
                <div id="commissionTab" class="tab-content active">
                    <h2>Commission New Matter Sensor</h2>
                    <form id="commissionForm">
                        <label>Matter Pairing Code (11 or 21 digits)</label>
                        <input type="text" id="pairingCode" required placeholder="e.g. 34970112332">
                        
                        <label>Building Name</label>
                        <input type="text" id="building" required>
                        
                        <label>Room Name</label>
                        <input type="text" id="room" required>
                        
                        <label>Location Detail</label>
                        <input type="text" id="detail" placeholder="e.g. Ceiling, Wall-mounted">
                        
                        <label>GPS Latitude</label>
                        <input type="number" step="any" id="lat">
                        
                        <label>GPS Longitude</label>
                        <input type="number" step="any" id="lon">
                        
                        <button type="submit" class="primary" id="submitBtn">Pair Sensor</button>
                    </form>
                    <div id="status" class="status-box"></div>
                </div>

                <!-- Tab 2: Commissioned Devices -->
                <div id="devicesTab" class="tab-content">
                    <div class="devices-header">
                        <h2 style="margin: 0;">Commissioned Devices</h2>
                        <button type="button" class="secondary" id="refreshDevicesBtn">Refresh</button>
                    </div>
                    <div id="devicesStatus" class="status-box"></div>
                    <table>
                        <thead>
                            <tr>
                                <th>Node ID</th>
                                <th>Device Info</th>
                                <th>Status</th>
                                <th>Action</th>
                            </tr>
                        </thead>
                        <tbody id="devicesTableBody">
                            <tr><td colspan="4" class="muted">Loading devices...</td></tr>
                        </tbody>
                    </table>
                </div>

                <script>
                    // Tab switching
                    document.querySelectorAll('.tab-btn').forEach(btn => {
                        btn.addEventListener('click', () => {
                            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
                            btn.classList.add('active');
                            const targetId = btn.getAttribute('data-tab');
                            document.getElementById(targetId).classList.add('active');
                            if (targetId === 'devicesTab') {
                                loadDevices();
                            }
                        });
                    });

                    // Commissioning form handler
                    document.getElementById('commissionForm').addEventListener('submit', async (e) => {
                        e.preventDefault();
                        const btn = document.getElementById('submitBtn');
                        const status = document.getElementById('status');
                        btn.disabled = true;
                        btn.innerText = 'Pairing (Observe device for success)...';
                        status.style.display = 'none';

                        const payload = {
                            pairingCode: document.getElementById('pairingCode').value,
                            building: document.getElementById('building').value,
                            room: document.getElementById('room').value,
                            detail: document.getElementById('detail').value,
                            lat: parseFloat(document.getElementById('lat').value) || null,
                            lon: parseFloat(document.getElementById('lon').value) || null
                        };

                        try {
                            const response = await fetch('/api/commission', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify(payload)
                            });
                            
                            const data = await response.json();
                            status.style.display = 'block';
                            
                            if (response.ok) {
                                status.className = 'status-box success';
                                status.innerText = \`Success! Matter Node ID: \${data.nodeId}\`;
                                document.getElementById('commissionForm').reset();
                            } else {
                                status.className = 'status-box error';
                                status.innerText = \`Error: \${data.error} (\${data.details})\`;
                            }
                        } catch (err) {
                            status.style.display = 'block';
                            status.className = 'status-box error';
                            status.innerText = 'Network error contacting the bridge.';
                        } finally {
                            btn.disabled = false;
                            btn.innerText = 'Pair Sensor';
                        }
                    });

                    // Load commissioned devices
                    async function loadDevices() {
                        const tbody = document.getElementById('devicesTableBody');
                        const statusBox = document.getElementById('devicesStatus');
                        tbody.innerHTML = '<tr><td colspan="4" class="muted">Loading devices...</td></tr>';

                        try {
                            const res = await fetch('/api/devices');
                            const data = await res.json();

                            if (!res.ok) {
                                throw new Error(data.error || 'Failed to load devices');
                            }

                            if (!data.devices || data.devices.length === 0) {
                                tbody.innerHTML = '<tr><td colspan="4" class="muted">No commissioned devices found.</td></tr>';
                                return;
                            }

                            tbody.innerHTML = '';
                            data.devices.forEach(dev => {
                                const tr = document.createElement('tr');

                                const infoParts = [dev.nodeLabel, dev.productName, dev.vendorName].filter(Boolean);
                                const infoText = infoParts.length > 0 ? infoParts.join(' · ') : 'Unknown device';

                                tr.innerHTML = \`
                                    <td>
                                        <div class="mono">\${dev.nodeId}</div>
                                        <div class="muted mono">0x\${dev.nodeIdHex}</div>
                                    </td>
                                    <td>\${infoText}</td>
                                    <td>
                                        <span class="badge \${dev.online ? 'badge-online' : 'badge-offline'}">
                                            \${dev.online ? 'Online' : 'Offline'}
                                        </span>
                                    </td>
                                    <td>
                                        <button
                                            type="button"
                                            class="danger decommission-btn"
                                            data-node-id="\${dev.nodeId}"
                                            \${dev.online ? '' : 'disabled title="Device must be online to remove fabric"'}
                                        >
                                            Remove Fabric
                                        </button>
                                    </td>
                                \`;
                                tbody.appendChild(tr);
                            });

                            document.querySelectorAll('.decommission-btn').forEach(btn => {
                                btn.addEventListener('click', () => handleDecommission(btn));
                            });
                        } catch (err) {
                            statusBox.style.display = 'block';
                            statusBox.className = 'status-box error';
                            statusBox.innerText = err.message || 'Failed to fetch devices.';
                            tbody.innerHTML = '<tr><td colspan="4" class="muted">Error loading devices.</td></tr>';
                        }
                    }

                    async function handleDecommission(btn) {
                        const nodeId = btn.getAttribute('data-node-id');
                        if (!confirm(\`Remove fabric and decommission node \${nodeId}? The device will be reset for recommissioning.\`)) {
                            return;
                        }

                        const statusBox = document.getElementById('devicesStatus');
                        statusBox.style.display = 'none';
                        btn.disabled = true;
                        btn.innerText = 'Removing...';

                        try {
                            const res = await fetch(\`/api/devices/\${encodeURIComponent(nodeId)}\`, {
                                method: 'DELETE'
                            });
                            const data = await res.json();

                            statusBox.style.display = 'block';
                            if (res.ok) {
                                statusBox.className = 'status-box success';
                                statusBox.innerText = \`Fabric removed from node \${nodeId}. Device can now be commissioned again.\`;
                                await loadDevices();
                            } else {
                                statusBox.className = 'status-box error';
                                statusBox.innerText = \`Failed to remove fabric: \${data.error} \${data.details ? '(' + data.details + ')' : ''}\`;
                                btn.disabled = false;
                                btn.innerText = 'Remove Fabric';
                            }
                        } catch (err) {
                            statusBox.style.display = 'block';
                            statusBox.className = 'status-box error';
                            statusBox.innerText = 'Network error while decommissioning device.';
                            btn.disabled = false;
                            btn.innerText = 'Remove Fabric';
                        }
                    }

                    document.getElementById('refreshDevicesBtn').addEventListener('click', loadDevices);
                </script>
            </body>
            </html>
        `);
    });

    // GET Endpoint: Lists all commissioned peers and their online status
    app.get("/api/devices", (req, res) => {
        try {
            const devices = [];
            for (const peer of serverNode.peers) {
                const nodeId = peer.state.commissioning.peerAddress?.nodeId;
                if (nodeId === undefined) continue;

                const basicInfo = peer.maybeStateOf(BasicInformationClient);

                devices.push({
                    id: peer.id,
                    nodeId: nodeId.toString(),
                    nodeIdHex: nodeId.toString(16),
                    online: Boolean(peer.lifecycle.isOnline),
                    nodeLabel: basicInfo?.nodeLabel || null,
                    productName: basicInfo?.productName || null,
                    vendorName: basicInfo?.vendorName || null
                });
            }
            res.json({ devices });
        } catch (error: any) {
            console.error("Failed to list commissioned devices:", error);
            res.status(500).json({ error: "Failed to list devices", details: error.message });
        }
    });

    // DELETE Endpoint: Removes fabric from an online node (decommissions it)
    app.delete("/api/devices/:nodeId", async (req, res) => {
        const { nodeId } = req.params;
        try {
            console.log(`Starting decommissioning for node ${nodeId}...`);
            const result = await decommissionSensor(serverNode, nodeId);
            console.log(`Successfully decommissioned node ${result.nodeId}`);
            res.json({ success: true, nodeId: result.nodeId });
        } catch (error: any) {
            console.error(`Decommissioning failed for node ${nodeId}:`, error);
            const statusCode = error.statusCode || 500;
            res.status(statusCode).json({ error: "Decommissioning failed", details: error.message });
        }
    });

    // POST Endpoint: Accepts JSON payload to trigger commissioning
    app.post("/api/commission", async (req, res) => {
        const { pairingCode, building, room, detail, lat, lon } = req.body;

        if (!pairingCode) {
            return res.status(400).json({ error: "pairingCode is required." });
        }

        try {
            console.log(`Starting commissioning for ${room} (${building})...`);

            const pairingData = ManualPairingCodeCodec.decode(pairingCode);

            const { nodeUUID, fabricUUID } = await commissionSensor(
                serverNode,
                pairingData.passcode,
                pairingData.shortDiscriminator
            );

            const deviceUuid = `${fabricUUID}-${nodeUUID?.toString(16)}`;

            console.log(`Paired Device UUID: ${deviceUuid}`);

            // TODO: Execute PostgreSQL insertion function here
            const payload: Record<string, any> = {
                device_id: deviceUuid,
                fabric_uuid: fabricUUID?.toString(),
                node_uuid: nodeUUID?.toString(),
                building_name: building,
                room_name: room,
                location_detail: detail,
                gps_lat: lat,
                gps_lon: lon,
                last_updated: unixTimestamp(new Date())
            };
            console.log("Metadata to insert:", payload);

            await publishToTopic("devices/metadata", payload).catch(err => {
                console.error("Failed to publish metadata to MQTT:", err);
            });

            res.json({ success: true, nodeId: nodeUUID?.toString(), fabricId: fabricUUID?.toString() });

        } catch (error: any) {
            console.error("Commissioning failed:", error);
            res.status(500).json({ error: "Commissioning failed", details: error.message });
        }
    });

    app.listen(port, "0.0.0.0", () => {
        console.log(`HTTP API and Frontend listening on http://0.0.0.0:${port}`);
    });
}

```

### Operational Notes

* **Thread / Sleepy End Devices (SED):** If a sensor is a battery-powered Thread Sleepy End Device, `peer.lifecycle.isOnline` reflects whether the controller currently holds an active CASE session/subscription with it. If you ever need to force-remove a dead or factory-reset node from the controller's own storage while it is offline, `await targetPeer.delete()` deletes the local entry without attempting to send `removeFabric` over the network.
* **MQTT / Database cleanup:** If you also want to mark the sensor as decommissioned in PostgreSQL/TimescaleDB, you can publish a removal event in the `DELETE /api/devices/:nodeId` handler right after `decommissionSensor` resolves.

# Prompt

Gemini Neon "Extract HTML file into separate file

export function startWebServer(serverNode: ServerNode, port: number = 3000) {
    const app = express();
    ... (rest of the function from commit ff7b4c2d9eb196f32cee519c97d5f41c77e2b486)

    app.listen(port, "0.0.0.0", () => {
        console.log(`HTTP API and Frontend listening on http://0.0.0.0:${port}`);
    });
}"

### 1. `public/index.html`

Create a `public` folder in your project root and save the extracted HTML (with template-literal escapes removed) as `public/index.html`:

```html
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>IEQ Matter Bridge</title>
    <style>
        body { font-family: system-ui, sans-serif; max-width: 800px; margin: 2rem auto; padding: 0 1rem; color: #222; }
        .tabs { display: flex; gap: 0.5rem; border-bottom: 2px solid #dee2e6; margin-bottom: 1.5rem; }
        .tab-btn { padding: 0.65rem 1.25rem; background: none; border: none; border-bottom: 3px solid transparent; cursor: pointer; font-size: 1rem; color: #555; margin-bottom: -2px; }
        .tab-btn.active { color: #007bff; border-bottom-color: #007bff; font-weight: 600; }
        .tab-content { display: none; }
        .tab-content.active { display: block; }
        input { display: block; width: 100%; box-sizing: border-box; margin-bottom: 1rem; padding: 0.5rem; border: 1px solid #ccc; border-radius: 4px; }
        button.primary { padding: 0.75rem 1.5rem; background: #007bff; color: white; border: none; border-radius: 4px; cursor: pointer; }
        button.primary:disabled { background: #ccc; cursor: not-allowed; }
        button.danger { padding: 0.45rem 0.85rem; background: #dc3545; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 0.875rem; }
        button.danger:disabled { background: #e2e6ea; color: #868e96; cursor: not-allowed; }
        button.secondary { padding: 0.45rem 0.9rem; background: #6c757d; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 0.875rem; }
        .status-box { margin-top: 1rem; padding: 1rem; border-radius: 4px; display: none; }
        .success { background: #d4edda; color: #155724; }
        .error { background: #f8d7da; color: #721c24; }
        .devices-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; }
        table { width: 100%; border-collapse: collapse; margin-top: 0.5rem; }
        th, td { text-align: left; padding: 0.75rem; border-bottom: 1px solid #dee2e6; }
        th { background: #f8f9fa; font-weight: 600; }
        .badge { display: inline-block; padding: 0.25rem 0.6rem; border-radius: 12px; font-size: 0.8rem; font-weight: 600; }
        .badge-online { background: #d4edda; color: #155724; }
        .badge-offline { background: #e2e6ea; color: #495057; }
        .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.85rem; }
        .muted { color: #6c757d; font-size: 0.85rem; }
    </style>
</head>
<body>
    <h1>IEQ Matter Bridge</h1>

    <div class="tabs">
        <button class="tab-btn active" data-tab="commissionTab">Commission Sensor</button>
        <button class="tab-btn" data-tab="devicesTab">Commissioned Devices</button>
    </div>

    <!-- Tab 1: Commission New Sensor -->
    <div id="commissionTab" class="tab-content active">
        <h2>Commission New Matter Sensor</h2>
        <form id="commissionForm">
            <label>Matter Pairing Code (11 or 21 digits)</label>
            <input type="text" id="pairingCode" required placeholder="e.g. 34970112332">
            
            <label>Building Name</label>
            <input type="text" id="building" required>
            
            <label>Room Name</label>
            <input type="text" id="room" required>
            
            <label>Location Detail</label>
            <input type="text" id="detail" placeholder="e.g. Ceiling, Wall-mounted">
            
            <label>GPS Latitude</label>
            <input type="number" step="any" id="lat">
            
            <label>GPS Longitude</label>
            <input type="number" step="any" id="lon">
            
            <button type="submit" class="primary" id="submitBtn">Pair Sensor</button>
        </form>
        <div id="status" class="status-box"></div>
    </div>

    <!-- Tab 2: Commissioned Devices -->
    <div id="devicesTab" class="tab-content">
        <div class="devices-header">
            <h2 style="margin: 0;">Commissioned Devices</h2>
            <button type="button" class="secondary" id="refreshDevicesBtn">Refresh</button>
        </div>
        <div id="devicesStatus" class="status-box"></div>
        <table>
            <thead>
                <tr>
                    <th>Node ID</th>
                    <th>Device Info</th>
                    <th>Status</th>
                    <th>Action</th>
                </tr>
            </thead>
            <tbody id="devicesTableBody">
                <tr><td colspan="4" class="muted">Loading devices...</td></tr>
            </tbody>
        </table>
    </div>

    <script>
        // Tab switching
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
                btn.classList.add('active');
                const targetId = btn.getAttribute('data-tab');
                document.getElementById(targetId).classList.add('active');
                if (targetId === 'devicesTab') {
                    loadDevices();
                }
            });
        });

        // Commissioning form handler
        document.getElementById('commissionForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = document.getElementById('submitBtn');
            const status = document.getElementById('status');
            btn.disabled = true;
            btn.innerText = 'Pairing (Observe device for success)...';
            status.style.display = 'none';

            const payload = {
                pairingCode: document.getElementById('pairingCode').value,
                building: document.getElementById('building').value,
                room: document.getElementById('room').value,
                detail: document.getElementById('detail').value,
                lat: parseFloat(document.getElementById('lat').value) || null,
                lon: parseFloat(document.getElementById('lon').value) || null
            };

            try {
                const response = await fetch('/api/commission', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                
                const data = await response.json();
                status.style.display = 'block';
                
                if (response.ok) {
                    status.className = 'status-box success';
                    status.innerText = `Success! Matter Node ID: ${data.nodeId}`;
                    document.getElementById('commissionForm').reset();
                } else {
                    status.className = 'status-box error';
                    status.innerText = `Error: ${data.error} (${data.details})`;
                }
            } catch (err) {
                status.style.display = 'block';
                status.className = 'status-box error';
                status.innerText = 'Network error contacting the bridge.';
            } finally {
                btn.disabled = false;
                btn.innerText = 'Pair Sensor';
            }
        });

        // Load commissioned devices
        async function loadDevices() {
            const tbody = document.getElementById('devicesTableBody');
            const statusBox = document.getElementById('devicesStatus');
            tbody.innerHTML = '<tr><td colspan="4" class="muted">Loading devices...</td></tr>';

            try {
                const res = await fetch('/api/devices');
                const data = await res.json();

                if (!res.ok) {
                    throw new Error(data.error || 'Failed to load devices');
                }

                if (!data.devices || data.devices.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="4" class="muted">No commissioned devices found.</td></tr>';
                    return;
                }

                tbody.innerHTML = '';
                data.devices.forEach(dev => {
                    const tr = document.createElement('tr');

                    const infoParts = [dev.nodeLabel, dev.productName, dev.vendorName].filter(Boolean);
                    const infoText = infoParts.length > 0 ? infoParts.join(' · ') : 'Unknown device';

                    tr.innerHTML = `
                        <td>
                            <div class="mono">${dev.nodeId}</div>
                            <div class="muted mono">0x${dev.nodeIdHex}</div>
                        </td>
                        <td>${infoText}</td>
                        <td>
                            <span class="badge ${dev.online ? 'badge-online' : 'badge-offline'}">
                                ${dev.online ? 'Online' : 'Offline'}
                            </span>
                        </td>
                        <td>
                            <button
                                type="button"
                                class="danger decommission-btn"
                                data-node-id="${dev.nodeId}"
                                ${dev.online ? '' : 'disabled title="Device must be online to remove fabric"'}
                            >
                                Remove Fabric
                            </button>
                        </td>
                    `;
                    tbody.appendChild(tr);
                });

                document.querySelectorAll('.decommission-btn').forEach(btn => {
                    btn.addEventListener('click', () => handleDecommission(btn));
                });
            } catch (err) {
                statusBox.style.display = 'block';
                statusBox.className = 'status-box error';
                statusBox.innerText = err.message || 'Failed to fetch devices.';
                tbody.innerHTML = '<tr><td colspan="4" class="muted">Error loading devices.</td></tr>';
            }
        }

        async function handleDecommission(btn) {
            const nodeId = btn.getAttribute('data-node-id');
            if (!confirm(`Remove fabric and decommission node ${nodeId}? The device will be reset for recommissioning.`)) {
                return;
            }

            const statusBox = document.getElementById('devicesStatus');
            statusBox.style.display = 'none';
            btn.disabled = true;
            btn.innerText = 'Removing...';

            try {
                const res = await fetch(`/api/devices/${encodeURIComponent(nodeId)}`, {
                    method: 'DELETE'
                });
                const data = await res.json();

                statusBox.style.display = 'block';
                if (res.ok) {
                    statusBox.className = 'status-box success';
                    statusBox.innerText = `Fabric removed from node ${nodeId}. Device can now be commissioned again.`;
                    await loadDevices();
                } else {
                    statusBox.className = 'status-box error';
                    statusBox.innerText = `Failed to remove fabric: ${data.error} ${data.details ? '(' + data.details + ')' : ''}`;
                    btn.disabled = false;
                    btn.innerText = 'Remove Fabric';
                }
            } catch (err) {
                statusBox.style.display = 'block';
                statusBox.className = 'status-box error';
                statusBox.innerText = 'Network error while decommissioning device.';
                btn.disabled = false;
                btn.innerText = 'Remove Fabric';
            }
        }

        document.getElementById('refreshDevicesBtn').addEventListener('click', loadDevices);
    </script>
</body>
</html>

```

---

### 2. Update `startWebServer`

Use `express.static` to serve `public/index.html` automatically at `/`. Add `path` (and `fileURLToPath` if your project uses ESM) at the top of your server file:

```ts
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function startWebServer(serverNode: ServerNode, port: number = 3000) {
    const app = express();
    app.use(express.json());

    // Serves public/index.html at "/" (adjust "../public" if this file is inside src/)
    app.use(express.static(path.join(__dirname, "../public")));

    // ... keep your existing /api/devices and /api/commission routes as-is ...

    app.listen(port, "0.0.0.0", () => {
        console.log(`HTTP API and Frontend listening on http://0.0.0.0:${port}`);
    });
}

```

> **Note:** If you compile TypeScript to a `dist/` folder, `path.join(process.cwd(), "public")` is often more reliable than `__dirname` since `public/` won't be copied into `dist/` unless configured in your build step. If you use CommonJS instead of ESM, omit the `fileURLToPath` lines since `__dirname` is already defined.

# Prompt
Gemini Neon "Add a button to actions, which will after consent delete an offline node from fabric, intended for devices, which has been reset and lost fabric. Hide that button to some context menu [Source: api.ts and index.html from b2d6bd0ed68a4d34b7125717ab06cbf58fb3e74d]" 

To support force-deleting offline nodes that have been factory-reset, expose `deleteDeviceFromFabric` as a dedicated endpoint in `api.ts` and place the button inside a `⋮` context menu in the **Action** column of `index.html`.

### 1. Backend (`api.ts`)

Add an offline guard to `deleteDeviceFromFabric` so online devices still go through normal decommissioning, then register a `DELETE /api/devices/:nodeId/force` route.

```ts
// Update deleteDeviceFromFabric to ensure it is only used on offline nodes
async function deleteDeviceFromFabric(serverNode: ServerNode, nodeIdStr: string) {
    let targetNodeId: NodeId;
    try {
        targetNodeId = NodeId(BigInt(nodeIdStr));
    } catch {
        throw Object.assign(new Error(`Invalid Node ID: ${nodeIdStr}`), { statusCode: 400 });
    }

    let targetPeer;
    for (const peer of serverNode.peers) {
        if (peer.state.commissioning.peerAddress?.nodeId === targetNodeId) {
            targetPeer = peer;
            break;
        }
    }

    if (!targetPeer) {
        throw Object.assign(new Error(`Node ${nodeIdStr} not found.`), { statusCode: 404 });
    }

    if (targetPeer.lifecycle.isOnline) {
        throw Object.assign(
            new Error(`Node ${nodeIdStr} is online. Use standard Remove Fabric instead.`),
            { statusCode: 409 }
        );
    }

    // Removes the peer locally from the controller without contacting the device
    await targetPeer.delete();

    return { nodeId: targetNodeId.toString() };
}

```

Add the new route right below `app.delete("/api/devices/:nodeId", ...)` inside `startWebServer`:

```ts
    // DELETE Endpoint: Force-deletes an offline/reset node from the local fabric
    app.delete("/api/devices/:nodeId/force", async (req, res) => {
        const { nodeId } = req.params;
        try {
            console.log(`Force deleting offline node ${nodeId} from fabric...`);
            const result = await deleteDeviceFromFabric(serverNode, nodeId);
            console.log(`Successfully force-deleted node ${result.nodeId}`);
            res.json({ success: true, nodeId: result.nodeId });
        } catch (error: any) {
            console.error(`Force delete failed for node ${nodeId}:`, error);
            const statusCode = error.statusCode || 500;
            res.status(statusCode).json({ error: "Force delete failed", details: error.message });
        }
    });

```

---

### 2. Frontend (`index.html`)

#### A. Add Context Menu Styles

Add these rules inside your `<style>` block:

```css
.action-cell { display: flex; align-items: center; gap: 0.4rem; }
.menu-wrapper { position: relative; display: inline-block; }
.menu-btn { padding: 0.35rem 0.55rem; background: #f8f9fa; color: #495057; border: 1px solid #ced4da; border-radius: 4px; cursor: pointer; font-size: 1rem; line-height: 1; }
.menu-btn:hover { background: #e9ecef; }
.context-menu { display: none; position: absolute; right: 0; top: calc(100% + 4px); min-width: 190px; background: #fff; border: 1px solid #dee2e6; border-radius: 6px; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12); z-index: 100; padding: 0.25rem 0; }
.context-menu.open { display: block; }
.context-menu-item { display: block; width: 100%; text-align: left; padding: 0.5rem 0.85rem; background: none; border: none; cursor: pointer; font-size: 0.85rem; color: #dc3545; }
.context-menu-item:hover:not(:disabled) { background: #f8d7da; }
.context-menu-item:disabled { color: #adb5bd; cursor: not-allowed; }

```

#### B. Update the Action Column & Handlers

In `loadDevices()`, replace the `<td>` for the action button and wire up the menu toggle and force-delete handler:

```js
// Inside data.devices.forEach(dev => { ... })
tr.innerHTML = `
    <td>
        <div class="mono">${dev.nodeId}</div>
        <div class="muted mono">0x${dev.nodeIdHex}</div>
    </td>
    <td>${infoText}</td>
    <td>
        <span class="badge ${dev.online ? 'badge-online' : 'badge-offline'}">
            ${dev.online ? 'Online' : 'Offline'}
        </span>
    </td>
    <td>
        <div class="action-cell">
            <button
                type="button"
                class="danger decommission-btn"
                data-node-id="${dev.nodeId}"
                ${dev.online ? '' : 'disabled title="Device must be online to remove fabric"'}
            >
                Remove Fabric
            </button>
            <div class="menu-wrapper">
                <button type="button" class="menu-btn" aria-label="More actions" title="More actions">⋮</button>
                <div class="context-menu">
                    <button
                        type="button"
                        class="context-menu-item force-delete-btn"
                        data-node-id="${dev.nodeId}"
                        ${dev.online ? 'disabled title="Only available for offline/reset devices"' : ''}
                    >
                        Force Delete (Offline)
                    </button>
                </div>
            </div>
        </div>
    </td>
`;

```

Right after attaching `.decommission-btn` listeners in `loadDevices()`, attach the menu toggle and force-delete listeners:

```js
document.querySelectorAll('.menu-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const menu = btn.nextElementSibling;
        const isOpen = menu.classList.contains('open');
        document.querySelectorAll('.context-menu.open').forEach(m => m.classList.remove('open'));
        if (!isOpen) menu.classList.add('open');
    });
});

document.querySelectorAll('.force-delete-btn').forEach(btn => {
    btn.addEventListener('click', () => handleForceDelete(btn));
});

```

Finally, add the outside-click closer and `handleForceDelete` function at the bottom of your `<script>` block:

```js
// Close any open context menu when clicking elsewhere
document.addEventListener('click', () => {
    document.querySelectorAll('.context-menu.open').forEach(m => m.classList.remove('open'));
});

async function handleForceDelete(btn) {
    const nodeId = btn.getAttribute('data-node-id');
    const confirmed = confirm(
        `Force delete offline node ${nodeId} from the fabric?\n\n` +
        `Only use this if the device has been factory-reset and lost its fabric. ` +
        `This removes the node from the controller without contacting the device.`
    );
    if (!confirmed) return;

    document.querySelectorAll('.context-menu.open').forEach(m => m.classList.remove('open'));

    const statusBox = document.getElementById('devicesStatus');
    statusBox.style.display = 'none';
    btn.disabled = true;

    try {
        const res = await fetch(`/api/devices/${encodeURIComponent(nodeId)}/force`, {
            method: 'DELETE'
        });
        const data = await res.json();

        statusBox.style.display = 'block';
        if (res.ok) {
            statusBox.className = 'status-box success';
            statusBox.innerText = `Offline node ${nodeId} was force-deleted from the fabric.`;
            await loadDevices();
        } else {
            statusBox.className = 'status-box error';
            statusBox.innerText = `Failed to force delete: ${data.error} ${data.details ? '(' + data.details + ')' : ''}`;
            btn.disabled = false;
        }
    } catch (err) {
        statusBox.style.display = 'block';
        statusBox.className = 'status-box error';
        statusBox.innerText = 'Network error while force-deleting device.';
        btn.disabled = false;
    }
}

```

# Prompt
Gemini 4 Neon 16. 12. 2026 "Add option View device metadata to context menu, it will fetch data from DB using postgrest api https://api.iot-system.dynv6.net/device_metadata (add query to the url to find exact device_id)
Add option edit device metadata, which will take data from inputs and publish them using mqtt in the same way as during commissioning (name of keys in mqtt payload is same as name of columns in DB). 
Provide whole modified index.html and api.ts" Provided api.ts and index.html from commit 4432cc4906a9f186e60834f133700675bc359688

Returned whole api.ts and index.html in commit 7f7cadc35f72d7d726c545e5ce6f23e9120e1883

# Prompt
Gemini Neon 21.12. "I have a security problem, in my matter controller running on raspberry pi I have a http web page running on express.js for commissioning and removing fabric, but it is without La and accessible in local network via port 3000 without any login and tls. How to resolve this security problem? I don’t want to expose it to the public internet and still I want to make it user friendly."

To secure your Express.js Matter controller UI without exposing it to the public internet, separate the problem into three layers: **isolating Express**, **adding trusted local TLS**, and **adding lightweight authentication**.

### 1. Lock Down Express to Localhost

First, stop Express from listening on all network interfaces (`0.0.0.0`). Bind it strictly to `127.0.0.1` so nothing on the LAN can bypass your reverse proxy or hit port 3000 directly.

```javascript
// In your Express entry point
app.listen(3000, '127.0.0.1', () => {
  console.log('Matter UI listening locally on 127.0.0.1:3000');
});

```

*Verification:* Run `ss -tulpn | grep 3000` on the Pi and confirm the local address shows `127.0.0.1:3000` instead of `*:3000` or `0.0.0.0:3000`.

---

### 2. Add Trusted Local TLS (No Browser Warnings)

Self-signed certificates ruin user-friendliness because browsers throw full-screen security warnings. Choose one of these two approaches depending on your network setup:

| Approach | Best For | User Experience |
| --- | --- | --- |
| **Reverse Proxy (Caddy/NGINX) + DNS-01** | Any LAN device (phones, laptops, guests) without installing extra apps | Seamless. Real Let's Encrypt HTTPS cert on a local IP; zero warnings. |
| **Tailscale (`tailscale serve`)** | Personal/admin access with zero domain or certificate management | Seamless on devices with Tailscale. Automatic HTTPS + WireGuard encryption. |

#### Option A: Caddy + Let's Encrypt DNS-01 (Best for pure LAN)

You do **not** need to open ports 80 or 443 on your router.

1. Point an `A` record on a domain you control (e.g., `matter.yourdomain.com`) to your Pi's static LAN IP (e.g., `192.168.1.50`).
2. Run **Caddy** (or NGINX + Certbot) on the Pi using the **DNS-01 challenge** (via your DNS provider's API, such as Cloudflare). Let's Encrypt verifies domain ownership via DNS TXT records, issuing a valid, browser-trusted TLS certificate without ever connecting to your Pi.
3. Proxy `[https://matter.yourdomain.com](https://matter.yourdomain.com)` to `[http://127.0.0.1:3000](http://127.0.0.1:3000)`.

#### Option B: Tailscale Serve (Easiest setup)

If only your own devices need to commission/remove fabrics:

1. Install Tailscale on the Pi and your client devices.
2. Enable **MagicDNS** and **HTTPS Certificates** in the Tailscale admin console.
3. Run `sudo tailscale serve --bg 3000`.
Tailscale automatically provisions a valid TLS cert for `https://<pi-hostname>.<tailnet>.ts.net`, proxies it to `127.0.0.1:3000`, and restricts access strictly to your tailnet—completely invisible to the LAN and the internet.

*(If your network is completely air-gapped with no internet access at all, use `mkcert` or `step-ca` to run a local CA, though you will need to install the root certificate on every client device.)*

---

### 3. Add User-Friendly Authentication

Avoid HTTP Basic Auth if you want a clean UI—browsers cache credentials awkwardly and don't offer a proper logout flow.

* **Session-Based Login in Express (Recommended for Option A):**
Add a single `/login` page backed by `express-session` and a hashed password (using `argon2` or `bcrypt`) stored in an environment variable or `.env` file.
* Set cookie flags: `httpOnly: true`, `secure: true`, `sameSite: 'strict'`.
* Set `app.set('trust proxy', 1)` in Express so `secure: true` works behind Caddy/NGINX.
* Protect all commissioning/fabric-removal routes with a simple `requireAuth` middleware.


* **Identity-Based Auth (If using Option B):**
Tailscale already authenticates the user at the network layer. You can optionally enforce Tailscale ACLs so only specific devices/users can reach port 443 on the Pi, eliminating the need for a separate login form altogether.

---

### 4. Quick Hardening Checklist

* **Firewall (`ufw`):** Allow only SSH (`22`) and HTTPS (`443`), and deny everything else incoming (`sudo ufw default deny incoming`).
* **Rate Limiting & Headers:** Add `helmet` and `express-rate-limit` to your Express app to block brute-force login attempts and mitigate CSRF/XSS on commissioning endpoints.
* **CSRF Protection:** Since removing a Matter fabric is a destructive action, ensure state-changing endpoints use `POST`/`DELETE` (never `GET`) and rely on `SameSite=Strict` cookies or a CSRF token.

Prompt "And what about keeping it local and access the website only via ssh? Is it possible? It would be easiest and secure way, wouldn’t it?"

Yes—using **SSH local port forwarding** (`ssh -L`) is completely possible and is the simplest, most secure way to access a localhost-only web UI if you are the primary user.

Because SSH handles both **encryption in transit** and **authentication**, you don't need a reverse proxy, TLS certificates, or an Express login system. The only trade-off is user-friendliness on mobile devices or for non-technical users, since anyone accessing the page must open an SSH tunnel first.

### How to Set It Up

1. **Bind Express strictly to localhost on the Raspberry Pi**
Ensure your Express app only listens on `127.0.0.1` so no device on the LAN can reach port 3000 directly:
```javascript
app.listen(3000, '127.0.0.1', () => {
  console.log('Matter UI listening locally on 127.0.0.1:3000');
});

```


*Verification:* Run `ss -tulpn | grep 3000` on the Pi and confirm it shows `127.0.0.1:3000` (not `0.0.0.0:3000` or `*:3000`). Trying to open `http://<pi-ip>:3000` from another device should now fail.
2. **Open the SSH tunnel from your computer**
Run the following command in your terminal (replace `<user>` and `<pi-ip>` with your Pi's username and IP address):
```bash
ssh -N -L 127.0.0.1:3000:127.0.0.1:3000 <user>@<pi-ip>

```


* `-N` tells SSH not to open an interactive shell—just hold the tunnel open.
* `-L 127.0.0.1:3000:127.0.0.1:3000` maps port `3000` on your computer's loopback interface to port `3000` on the Pi's loopback interface.


*Verification:* Open `http://localhost:3000` in your browser. Your Matter controller UI should load normally, while all traffic between your computer and the Pi is encrypted over SSH. Press `Ctrl+C` in the terminal to close the tunnel when you're done.
3. **Make it user-friendly with an SSH config alias**
Instead of typing the full command every time, add an entry to `~/.ssh/config` on your computer:
```text
Host matter-ui
    HostName <pi-ip>
    User <user>
    LocalForward 127.0.0.1:3000 127.0.0.1:3000
    RequestTTY no

```


Now you only need to run:
```bash
ssh -N matter-ui

```


*Verification:* Run `ssh -N matter-ui` and refresh `http://localhost:3000` in your browser to confirm the shortcut opens the tunnel immediately.

### One Security Detail to Check

Since SSH is now the only gatekeeper to your Matter controller, make sure you are using **SSH key authentication** rather than a password. If you want to lock it down further, you can restrict forwarding in `/etc/ssh/sshd_config` on the Pi so SSH only permits tunneling to that specific port (`PermitOpen 127.0.0.1:3000`).
