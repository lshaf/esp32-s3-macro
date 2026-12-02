# ESP32-S3 Macro

Turn an ESP32-S3 Super Mini into a USB macro keyboard and mouse. Wire up to 8 buttons, give each one its own script, and edit everything from the browser.

**Web editor and installer: https://lshaf.github.io/esp32-s3-macro/**

Open it in Chrome or Edge (Web Serial is required).

## Install the firmware

### From the website

1. Put the board in download mode: hold **BOOT**, tap **RST** (or plug it in while holding BOOT).
2. Open the [web editor](https://lshaf.github.io/esp32-s3-macro/), click **Install firmware**, pick the board's port.
3. Press **RST** when it finishes. Your saved macros are kept.

### With esptool

Download `esp32-s3-macro.bin` from the website (Install firmware → Download .bin). It already contains the bootloader and partition table, so it is flashed at address `0x0`:

```sh
pip install esptool
esptool --chip esp32s3 write-flash 0x0 esp32-s3-macro.bin
```

Press **RST** afterwards if the board does not restart by itself.

## Wiring

Connect a momentary button between a GPIO and **GND** for each macro. No resistor is needed (the internal pull-up is used). The editor's GPIO picker shows which pins are free on the board.

The onboard RGB LED shows the state: red = idle, green = a macro is running.

## Pin modes

| Mode   | Behaviour |
|--------|-----------|
| Toggle | Press to start, press again to stop. |
| Hold   | Runs while the button is held, stops on release. |
| Once   | Each press runs the macro one time. A plain `LOOP` ends the run instead of repeating; pressing again restarts it. |

Pressing another pin's button switches to its macro.

## Script language

One command per line. Lines starting with `#` are comments. The editor autocompletes commands and key names and checks every line as you type.

| Command | What it does |
|---------|--------------|
| `STRING text` | Type text |
| `STRINGLN text` | Type text, then Enter |
| `KEY CTRL+SHIFT+ESC` | Press a key or combo once |
| `HOLD SHIFT` / `RELEASE SHIFT` | Hold / release keys. `RELEASE ALL` releases everything |
| `DELAY 500` | Wait, in milliseconds |
| `MOVE 100 -50` | Move the mouse by x y (− is left / up) |
| `CLICK RIGHT` / `DOUBLECLICK` | Click LEFT (default), RIGHT or MIDDLE |
| `MOUSEDOWN` / `MOUSEUP` | Hold / release a mouse button (for dragging) |
| `SCROLL -3` | Scroll wheel (+ up, − down) |
| `DO 5` … `LOOP` | Repeat the lines in between 5 times. `DO` with no number repeats until stopped. Can be nested |
| `LOOP` | Without a `DO`: start the macro over (ends it in Once mode) |

Keys: a–z, 0–9, F1–F12, ENTER, ESC, TAB, SPACE, BACKSPACE, DELETE, INSERT, UP, DOWN, LEFT, RIGHT, HOME, END, PAGEUP, PAGEDOWN, CAPSLOCK, PRINTSCREEN, SCROLLLOCK, PAUSE, NUMLOCK, MENU, CTRL, SHIFT, ALT, WIN (plus RCTRL, RSHIFT, RALT).

Example, an auto clicker:

```
# Left click 10 times per second until stopped
CLICK
DELAY 100
LOOP
```

## Build from source

Requires [PlatformIO](https://platformio.org/).

```sh
pio run                # build; also writes .pio/build/esp32-s3-supermini/esp32-s3-macro.bin (flash at 0x0)
pio run -t upload      # flash over USB (board in download mode)
```

The web editor is plain HTML/JS in [`web/`](web/); serve that folder locally to try it. Every push to `main` builds the firmware and publishes the site and firmware to GitHub Pages.
