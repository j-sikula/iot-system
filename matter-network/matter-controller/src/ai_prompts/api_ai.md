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

Gemini Neon ""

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