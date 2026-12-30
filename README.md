# GARDENA smart mowers for Homebridge

Control a GARDENA smart robotic mower from Apple Home and check its battery level. This unofficial Homebridge plugin lets you choose how the mower appears.

| Mode | Apple Home device | Controls |
| --- | --- | --- |
| `switch` (default) | HomeKit switch | Turn on to mow for a fixed time. Turn off to park until the next scheduled run. |
| `vacuum` | Matter robot vacuum | Start, pause, resume the GARDENA schedule, or return to the dock. |

> [!WARNING]
> Turning on the switch or starting a cleaning cycle can start the real mower, including through Siri and automations. Check the lawn and supervise the first run. An accepted command does not confirm that the mower has started or stopped. Use the physical stop button in an emergency.

## Requirements

- Homebridge 2 with a compatible Node.js version (22, 24 or 26).
- A GARDENA smart mower, its gateway and internet access.
- For vacuum mode, Homebridge with external Matter accessory support and a compatible Matter controller.

Sign in to the [Husqvarna Developer Portal](https://developer.husqvarnagroup.cloud/) with the account that manages the mower. Create an application and enable both the **Authentication API** and the [GARDENA smart system API](https://developer.husqvarnagroup.cloud/apis/GARDENA+smart+system+API). Keep your application key and secret private, including in configuration backups.

## Install

In the Homebridge web UI, open **Plugins** and search for `homebridge-gardena-smart`. If it appears, select **Install** and continue to [Configure](#configure). If the package is unavailable in search, install the [GitHub Release](https://github.com/Wadenschwinger/homebridge-gardena-smart/releases/latest) manually.

Back up your Homebridge configuration. Run the command that matches your installation.

**Docker or local installation** — If your plugins live in `/homebridge/node_modules`, run these commands inside the Homebridge container or environment.

```sh
cd /homebridge
npm install --save https://github.com/Wadenschwinger/homebridge-gardena-smart/releases/download/v0.5.1/homebridge-gardena-smart-0.5.1.tgz
```

**Global npm installation** — Use the same Node.js environment as Homebridge.

```sh
npm install -g https://github.com/Wadenschwinger/homebridge-gardena-smart/releases/download/v0.5.1/homebridge-gardena-smart-0.5.1.tgz
```

Restart Homebridge. The installed package is called `homebridge-gardena-smart`.

## Configure

In **Plugins**, open the plugin settings. Choose **Simple switch (HomeKit)** or **Robot vacuum (Matter)** under **Expose mower as**. Enter your application key and secret, save, and restart Homebridge.

If you prefer editing JSON, add one entry per mower to the existing `platforms` array in `config.json`. Replace the placeholders locally.

```json
{
  "platform": "GardenaSmart",
  "name": "Robot mower",
  "mode": "switch",
  "clientId": "YOUR_APPLICATION_KEY",
  "clientSecret": "YOUR_APPLICATION_SECRET",
  "mowingDurationSeconds": 1800
}
```

Check the battery in Apple Home before testing the switch. With this example, turning it on starts a 30-minute run.

### Use a Matter robot vacuum

Change the same entry to `"mode": "vacuum"`. For example, the following configuration lets you pair and inspect the device while keeping Matter start and resume commands disabled.

```json
{
  "platform": "GardenaSmart",
  "name": "Robot mower",
  "mode": "vacuum",
  "clientId": "YOUR_APPLICATION_KEY",
  "clientSecret": "YOUR_APPLICATION_SECRET",
  "mowingDurationSeconds": 1800,
  "allowStart": false
}
```

1. If you only use external Matter devices, set `enabled` to `false` and `externalsOnly` to `true` under `bridge.matter`. Keep your existing Matter bridge settings if you already use one.
2. Restart Homebridge and pair the mower in Apple Home using its individual Matter setup code.
3. To enable **Clean** and **Resume**, set `allowStart` to `true` and restart. This option applies only to vacuum mode. Existing GARDENA schedules remain active independently.

| Vacuum command | Mower action |
| --- | --- |
| Clean | Mow for the configured duration. Quick mode caps the run at 30 minutes. |
| Pause | Park until further notice. |
| Resume | Return to the GARDENA schedule. |
| Go home | Park until the next scheduled run. |

### Optional settings

| Setting | When to use it |
| --- | --- |
| `mowingDurationSeconds` | Defaults to 10800 seconds (3 hours). Use a multiple of 60 from 60 to 86400. |
| `locationId` | For multiple locations, choose the location ID from the GARDENA API v2 response to `GET /locations`. |
| `deviceId` | For multiple mowers, use `relationships.device.data.id` from the matching `MOWER` entry in `GET /locations/{locationId}`. |

### Upgrade or change modes

**Upgrading from the GitHub-only package (0.4.x or earlier)** — Back up your Homebridge configuration and keep your mower settings. Remove `homebridge-gardena-smart-personal` from the same environment where you installed it, then install `homebridge-gardena-smart`. Do not load both packages together. If your Homebridge plugin allowlist or child bridge refers to the previous package name, update it as well. Restart Homebridge and check the mower status before enabling automations. The plugin keeps the previous Matter device ID calculation, but a change in Homebridge registration can still require pairing again.

Existing `GardenaSmartMower` accessories and `SilenoVacuum` platforms still work. To use the selector, replace the old entry with one `GardenaSmart` platform entry, keeping your credentials, IDs and duration. Remove the old entry before restarting to avoid duplicate controls. Check pairing and automations after switching modes.

## Connection and start checks

Both modes require an active event stream and an online radio link for commands. Starting or resuming also requires an OK mower state and a reported activity. If the mower reports a fault, you can still request parking while connected. Check the GARDENA app for the fault before trying again.

The plugin checks the WebSocket every minute. A missing reply at the next check triggers a reconnect. During reconnects, the plugin keeps the same mower ID until Homebridge restarts. Set `deviceId` to keep that selection across restarts.

## Troubleshooting

- **HTTP 401 or 403** — Check your credentials, account access and both API permissions.
- **Missing or ambiguous location or mower** — Set the corresponding ID above.
- **Offline** — Check the gateway and radio connection in the GARDENA app. Commands are blocked when the event stream disconnects or the mower has no confirmed online status. The Matter battery reading may be stale. The first reconnection attempt follows a five-minute delay.

## Development

Run `npm ci` and then `npm test` in a clone of the repository. Tests use simulated responses and send no commands to a real mower. Keep credentials, configuration files, device IDs, pairing codes and full logs out of issue reports.

[MIT license](LICENSE)
