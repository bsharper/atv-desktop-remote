# ATV Desktop Remote
A simple menubar app that allows you to control an Apple TV from your desktop

 ![What this application looks like when running in either light or dark mode](screenshot_new.png)



## Installation 

If you have homebrew installed `brew install atv-remote`

macOS and Windows versions can be downloaded from here: https://github.com/bsharper/atv-desktop-remote/releases


## Usage

 1. Keys are mapped to the keyboard when the application is open (pressing return or enter on the keyboard for select, delete for Menu, etc).
 2. Press `Option`, or `Alt` on Windows, to see what the characters are mapped to when the application is open.
 3. Long press buttons now works to simulate long presses on the remote
 
 <p align="center">
  <img src="buttonpress.gif" alt="long press button animation" width="200"/>
</p>
 
 
 
## Running

 1. Run `npm i --legacy-peer-deps` (other package manages may also work)
 2. Run `npm start`
 3. The application runs in the menubar. Look for a tiny remote icon and click on it. Right-click for more options.
 4. The first time the app runs it will need to pair with an Apple TV. You can pair with more than one. Having trouble pairing? See [PAIRING.md](PAIRING.md).
 5. Press `Cmd+Shift+R` to open the application from anywhere. On Windows its `Win+Shift+R`

## Ubuntu notes

Ubuntu is supported for local development/builds.

1. Install common Electron runtime dependencies:
   - `sudo apt install -y libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 libasound2t64 libgbm1 libatspi2.0-0`
2. Install dependencies and run:
   - `npm i --legacy-peer-deps`
   - `npm start`
3. Build Linux artifacts:
   - `npm run build:linux`

Notes:
- On GNOME, tray/menu-bar icons may require an AppIndicator extension to be visible.
- Under Wayland, some global shortcuts can be restricted by desktop/session policies.

## Building

1. `electron-builder` is used to create a standalone application.

## Notes

This is cobbled together from a few projects I've worked on. It works well enough for me for daily use, so I figured others might like it. 

This project is built using [pyatv.](https://pyatv.dev/)

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/brianharper)
