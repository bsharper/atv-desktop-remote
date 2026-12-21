# Pairing Troubleshooting

ATV Remote pairs with your Apple TV over the local network using Apple's Companion protocol. If you see **"Could not start pairing."** or your Apple TV doesn't show a 4-digit PIN, work through the checks below.

## "Could not start pairing." (No PIN appears on the TV)

Even when your Apple TV shows up in the device list, tvOS can reject the pairing request with `"Pairing not allowed"` depending on the Apple TV's settings or state.

### 1. Temporarily disable Apple TV Restrictions
If Restrictions are enabled on your Apple TV, tvOS may block third-party Remote / Companion pairing requests.

1. On your Apple TV, open **Settings → General → Restrictions**.
2. Disable **Restrictions** (or allow AirPlay / Remote App access if individually restricted).
3. Pair ATV Remote with your Apple TV and enter the 4-digit PIN.
4. Once paired, you can re-enable Restrictions — ATV Remote will continue using the saved credentials.

### 2. Check AirPlay & HomeKit access settings
1. On your Apple TV, open **Settings → AirPlay and HomeKit → Allow Access** (or **Settings → AirPlay** on older tvOS versions).
2. Set **Allow Access** to **Anyone on the Same Network** or **Everyone** (rather than **Only People Sharing This Home**).
3. If a password is required for AirPlay access, temporarily disable it while pairing.

### 3. Make sure the Apple TV is awake and not stuck
- Wake the Apple TV so it is on the Home Screen (not asleep or waiting on an initial setup or system dialog).
- Check **Settings → Remotes and Devices → Remote App and Devices**.
- If a prior pairing attempt failed halfway, restart the Apple TV (**Settings → System → Restart**) to clear any stale pairing state.

## Apple TV not found or pairing times out

### 1. Confirm both devices are on the same network
- Your computer and Apple TV must be on the same local network/subnet so mDNS (Bonjour) discovery and Companion TCP connections work.
- Avoid guest Wi-Fi networks, separate VLANs, active VPNs that route local traffic away, or router **AP / Client Isolation** settings.

### 2. Check OS local network and firewall permissions
- **macOS:** Open **System Settings → Privacy & Security → Local Network** and make sure **ATV Remote** is allowed. If you use a firewall such as Little Snitch, allow local network connections from **ATV Remote** and **ATV Remote Helper (Renderer)**.
- **Windows:** Allow **ATV Remote** through Windows Defender Firewall for Private networks.
- **Linux:** Ensure mDNS (UDP port `5353`) and outbound TCP to your Apple TV's local IP aren't blocked by your firewall (`ufw`, `firewalld`, etc.).

### 3. Clear saved data and retry
If you previously paired an Apple TV or updated tvOS and pairing keeps failing:

1. Right-click the ATV Remote menubar/tray icon.
2. Select **Clear saved data**.
3. Try pairing again.
