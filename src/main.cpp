#include <Arduino.h>
#include <LittleFS.h>
#include <USB.h>
#include <USBHIDKeyboard.h>
#include <USBHIDMouse.h>
#include <vector>

// ── Pins ────────────────────────────────────────────────────────────────────
// Trigger pins are set from the web editor. Each one is a momentary button to
// GND (internal pull-up) and runs its own macro.
static const uint8_t LED_PIN     = 48;  // onboard WS2812 RGB LED
static const uint8_t MAX_SLOTS   = 8;
static const uint8_t DEFAULT_PIN = 13;

static const uint32_t DEBOUNCE_MS = 40;
static const uint32_t KEY_HOLD_MS = 15;     // how long a KEY combo is held
static const uint32_t CLICK_HOLD_MS = 30;   // how long a CLICK button is held
static const size_t   MAX_MACRO   = 16384;  // bytes, all slots together
static const size_t   MAX_LINE    = 1024;   // longest serial / macro line
static const int32_t  MAX_MOVE    = 10000;  // MOVE limit per axis, keeps loop() responsive
static const uint32_t RX_TIMEOUT_MS = 3000; // abandon an upload that stops arriving
// All pins and macros live in one file, in the same @SAVED / @SLOT format the
// serial protocol uses, so a save replaces everything at once.
static const char*    CONFIG_FILE = "/config.txt";
static const char*    CONFIG_TMP  = "/config.tmp";
static const char*    LEGACY_FILE = "/macro.txt";  // single macro of older firmware
static const char*    LEGACY_STAMP = "/macro.ts";

static const char* DEFAULT_MACRO =
    "# Tap Up arrow until the button is pressed again\n"
    "KEY UP\n"
    "DELAY 35\n"
    "LOOP\n";

USBHIDKeyboard Keyboard;
USBHIDMouse    Mouse;

// ── Compiled macro ──────────────────────────────────────────────────────────
// A key is stored as uint16_t: low byte = code, RAW_FLAG = TinyUSB HID usage
// (for keys the Arduino keymap lacks, e.g. Print Screen).
static const uint16_t RAW_FLAG = 0x100;

enum CmdType { C_TYPE, C_TAP, C_HOLD, C_RELEASE, C_RELEASE_ALL, C_DELAY,
               C_MOVE, C_CLICK, C_MDOWN, C_MUP, C_SCROLL, C_DO, C_LOOP };

struct Cmd {
  CmdType type;
  String text;                 // C_TYPE
  std::vector<uint16_t> keys;  // C_TAP / C_HOLD / C_RELEASE
  int32_t a = 0, b = 0;        // numbers (ms, x/y, button/count, wheel)
                               // C_DO: a = count (0 = forever)
                               // C_LOOP: a = index of matching C_DO (-1 = restart macro)
};

// A trigger pin and the macro it runs.
//   toggle: press to start, press again to stop
//   hold:   runs while the button is held, stops on release
//   once:   each press runs the macro one time (a bare LOOP ends it instead of
//           repeating); pressing again while it runs restarts it
enum Mode : uint8_t { M_TOGGLE, M_HOLD, M_ONCE };
static const char* MODE_NAMES[] = {"toggle", "hold", "once"};

struct Slot {
  uint8_t pin  = DEFAULT_PIN;
  Mode    mode = M_TOGGLE;
  bool    valid = true;  // false = malformed @SLOT line
  String  text;
  std::vector<Cmd> program;
  int      lastReading  = HIGH;
  int      stableState  = HIGH;
  uint32_t lastChangeMs = 0;
};

std::vector<Slot> slots;
String savedAt;  // e.g. "2026-10-01 14:32:05", empty if never saved

// ── Runner state ────────────────────────────────────────────────────────────
int      runningSlot = -1;  // index into slots, -1 = idle
size_t   pc          = 0;
uint32_t waitUntil   = 0;
std::vector<int32_t> loopLeft;  // remaining passes per C_DO, indexed by pc

void setLed() {
  if (runningSlot >= 0) neopixelWrite(LED_PIN, 0, 40, 0);  // green = running
  else                  neopixelWrite(LED_PIN, 40, 0, 0);  // red   = idle
}

// GPIOs that can take a button on the ESP32-S3: not USB (19/20), flash/PSRAM
// (22-37), strapping pins 45/46, or the RGB LED (48).
bool pinAllowed(int p) {
  return (p >= 0 && p <= 18) || p == 21 || (p >= 38 && p <= 44) || p == 47;
}

// ── Parsing ─────────────────────────────────────────────────────────────────
struct KeyName { const char* name; uint16_t code; };
static const KeyName KEY_NAMES[] = {
  {"CTRL", KEY_LEFT_CTRL}, {"CONTROL", KEY_LEFT_CTRL}, {"SHIFT", KEY_LEFT_SHIFT},
  {"ALT", KEY_LEFT_ALT}, {"GUI", KEY_LEFT_GUI}, {"WIN", KEY_LEFT_GUI},
  {"WINDOWS", KEY_LEFT_GUI}, {"CMD", KEY_LEFT_GUI},
  {"RCTRL", KEY_RIGHT_CTRL}, {"RSHIFT", KEY_RIGHT_SHIFT}, {"RALT", KEY_RIGHT_ALT},
  {"ENTER", KEY_RETURN}, {"RETURN", KEY_RETURN}, {"ESC", KEY_ESC},
  {"ESCAPE", KEY_ESC}, {"TAB", KEY_TAB}, {"BACKSPACE", KEY_BACKSPACE},
  {"DELETE", KEY_DELETE}, {"DEL", KEY_DELETE}, {"INSERT", KEY_INSERT},
  {"SPACE", ' '}, {"UP", KEY_UP_ARROW}, {"DOWN", KEY_DOWN_ARROW},
  {"LEFT", KEY_LEFT_ARROW}, {"RIGHT", KEY_RIGHT_ARROW}, {"HOME", KEY_HOME},
  {"END", KEY_END}, {"PAGEUP", KEY_PAGE_UP}, {"PAGEDOWN", KEY_PAGE_DOWN},
  {"CAPSLOCK", KEY_CAPS_LOCK},
  {"PRINTSCREEN", RAW_FLAG | 0x46}, {"SCROLLLOCK", RAW_FLAG | 0x47},
  {"PAUSE", RAW_FLAG | 0x48}, {"NUMLOCK", RAW_FLAG | 0x53},
  {"MENU", RAW_FLAG | 0x65},
};

bool parseKey(String name, uint16_t& out) {
  name.trim();
  if (name.isEmpty()) return false;
  if (name.length() == 1) {
    char c = name[0];
    if (c >= 'A' && c <= 'Z') c += 'a' - 'A';  // CTRL+C must not add Shift
    out = (uint8_t)c;
    return true;
  }
  name.toUpperCase();
  for (const KeyName& k : KEY_NAMES) {
    if (name == k.name) { out = k.code; return true; }
  }
  if (name[0] == 'F') {
    int n = name.substring(1).toInt();
    if (n >= 1 && n <= 12) { out = KEY_F1 + n - 1; return true; }
  }
  return false;
}

bool parseKeys(const String& arg, std::vector<uint16_t>& keys, String& err) {
  int start = 0;
  while (start <= (int)arg.length()) {
    int plus = arg.indexOf('+', start + 1);  // +1 so a lone "+" key is allowed
    if (plus < 0) plus = arg.length();
    String part = arg.substring(start, plus);
    uint16_t code;
    if (!parseKey(part, code)) { err = "unknown key '" + part + "'"; return false; }
    keys.push_back(code);
    start = plus + 1;
  }
  if (keys.empty()) { err = "missing key"; return false; }
  return true;
}

bool parseInt(const String& s, int32_t& out) {
  String t = s;
  t.trim();
  if (t.isEmpty()) return false;
  for (size_t i = 0; i < t.length(); i++) {
    if (!isDigit(t[i]) && !(i == 0 && t[i] == '-')) return false;
  }
  out = t.toInt();
  return true;
}

bool parseButton(String s, int32_t& out) {
  s.trim();
  s.toUpperCase();
  if (s == "" || s == "LEFT")  { out = MOUSE_LEFT;   return true; }
  if (s == "RIGHT")            { out = MOUSE_RIGHT;  return true; }
  if (s == "MIDDLE")           { out = MOUSE_MIDDLE; return true; }
  return false;
}

// Returns false (with err) for an invalid line. Blank/comment lines yield no Cmd.
bool parseLine(String line, std::vector<Cmd>& out, String& err) {
  line.trim();
  if (line.isEmpty() || line[0] == '#') return true;

  int sp = line.indexOf(' ');
  String op  = sp < 0 ? line : line.substring(0, sp);
  String arg = sp < 0 ? "" : line.substring(sp + 1);
  op.toUpperCase();
  Cmd c;

  if (op == "STRING" || op == "STRINGLN") {
    c.type = C_TYPE;
    c.text = arg;
    if (op == "STRINGLN") c.text += '\n';
  } else if (op == "KEY" || op == "HOLD") {
    c.type = op == "KEY" ? C_TAP : C_HOLD;
    if (!parseKeys(arg, c.keys, err)) return false;
  } else if (op == "RELEASE") {
    String a = arg;
    a.trim();
    a.toUpperCase();
    if (a == "" || a == "ALL") c.type = C_RELEASE_ALL;
    else {
      c.type = C_RELEASE;
      if (!parseKeys(arg, c.keys, err)) return false;
    }
  } else if (op == "DELAY") {
    c.type = C_DELAY;
    if (!parseInt(arg, c.a) || c.a < 0) { err = "DELAY needs milliseconds"; return false; }
  } else if (op == "MOVE") {
    c.type = C_MOVE;
    arg.trim();
    int s2 = arg.indexOf(' ');
    if (s2 < 0 || !parseInt(arg.substring(0, s2), c.a) || !parseInt(arg.substring(s2 + 1), c.b)) {
      err = "MOVE needs x y";
      return false;
    }
    if (abs(c.a) > MAX_MOVE || abs(c.b) > MAX_MOVE) {
      err = "MOVE x and y must be between -" + String(MAX_MOVE) + " and " + String(MAX_MOVE);
      return false;
    }
  } else if (op == "CLICK" || op == "DOUBLECLICK") {
    c.type = C_CLICK;
    c.b = op == "CLICK" ? 1 : 2;
    if (!parseButton(arg, c.a)) { err = "button must be LEFT, RIGHT or MIDDLE"; return false; }
  } else if (op == "MOUSEDOWN" || op == "MOUSEUP") {
    c.type = op == "MOUSEDOWN" ? C_MDOWN : C_MUP;
    if (!parseButton(arg, c.a)) { err = "button must be LEFT, RIGHT or MIDDLE"; return false; }
  } else if (op == "SCROLL") {
    c.type = C_SCROLL;
    if (!parseInt(arg, c.a)) { err = "SCROLL needs a number (+ up, - down)"; return false; }
  } else if (op == "DO") {
    c.type = C_DO;
    arg.trim();
    if (arg.length() && (!parseInt(arg, c.a) || c.a < 1)) { err = "DO needs a count of 1 or more (or nothing = forever)"; return false; }
  } else if (op == "LOOP") {
    c.type = C_LOOP;
    c.a = -1;
  } else {
    err = "unknown command '" + op + "'";
    return false;
  }
  out.push_back(c);
  return true;
}

// Compiles text into prog. Prints "@ERR <slot> <line> <msg>" for each bad line.
bool compile(const String& text, std::vector<Cmd>& prog, int slot) {
  prog.clear();
  bool ok = true;
  int lineNo = 0, start = 0;
  std::vector<std::pair<int32_t, int>> open;  // (C_DO index, line) of unclosed DOs
  while (start < (int)text.length()) {
    int nl = text.indexOf('\n', start);
    if (nl < 0) nl = text.length();
    lineNo++;
    String err;
    size_t before = prog.size();
    if (!parseLine(text.substring(start, nl), prog, err)) {
      Serial.printf("@ERR %d %d %s\n", slot, lineNo, err.c_str());
      ok = false;
    } else if (prog.size() > before) {
      Cmd& c = prog.back();
      if (c.type == C_DO) {
        open.push_back({(int32_t)before, lineNo});
      } else if (c.type == C_LOOP && !open.empty()) {
        c.a = open.back().first;
        open.pop_back();
      }
    }
    start = nl + 1;
  }
  for (auto& o : open) {
    Serial.printf("@ERR %d %d DO without matching LOOP\n", slot, o.second);
    ok = false;
  }
  return ok;
}

// ── Storage ─────────────────────────────────────────────────────────────────
String readFile(const char* path) {
  String out;
  File f = LittleFS.open(path, "r");
  if (f) {
    out = f.readString();
    f.close();
  }
  return out;
}

// Parses "<gpio> <toggle|hold|once>" (the part after "@SLOT ").
bool parseSlot(String args, Slot& s) {
  args.trim();
  int sp = args.indexOf(' ');
  if (sp < 0) return false;
  int32_t pin;
  String mode = args.substring(sp + 1);
  mode.trim();
  mode.toLowerCase();
  if (!parseInt(args.substring(0, sp), pin) || pin < 0 || pin > 254) return false;
  for (uint8_t m = 0; m < 3; m++) {
    if (mode == MODE_NAMES[m]) {
      s.pin  = pin;
      s.mode = (Mode)m;
      return true;
    }
  }
  return false;
}

void setupPins() {
  for (Slot& s : slots) {
    pinMode(s.pin, INPUT_PULLUP);
    delayMicroseconds(50);
    s.lastReading = s.stableState = digitalRead(s.pin);  // a held button must not fire
    s.lastChangeMs = millis();
  }
}

void loadConfig() {
  slots.clear();
  savedAt = "";
  if (LittleFS.exists(CONFIG_FILE)) {
    String all = readFile(CONFIG_FILE);
    bool keep = false;  // text lines belong to an accepted slot
    int start = 0;
    while (start < (int)all.length()) {
      int nl = all.indexOf('\n', start);
      if (nl < 0) nl = all.length();
      String line = all.substring(start, nl);
      start = nl + 1;
      if (line.startsWith("@SAVED ")) {
        savedAt = line.substring(7);
      } else if (line.startsWith("@SLOT ")) {
        Slot s;
        keep = parseSlot(line.substring(6), s) && pinAllowed(s.pin) && slots.size() < MAX_SLOTS;
        if (keep) slots.push_back(s);
      } else if (keep) {
        slots.back().text += line + "\n";
      }
    }
  } else {
    Slot s;
    s.text = LittleFS.exists(LEGACY_FILE) ? readFile(LEGACY_FILE) : String(DEFAULT_MACRO);
    slots.push_back(s);
    savedAt = readFile(LEGACY_STAMP);
  }
  savedAt.trim();
  for (size_t i = 0; i < slots.size(); i++) {
    if (!compile(slots[i].text, slots[i].program, i)) slots[i].program.clear();  // never run half a macro
  }
  setupPins();
}

bool saveConfig(const std::vector<Slot>& list, const String& stamp) {
  String out;
  if (stamp.length()) out += "@SAVED " + stamp + "\n";
  for (const Slot& s : list) {
    out += "@SLOT " + String(s.pin) + " " + MODE_NAMES[s.mode] + "\n";
    out += s.text;
    if (s.text.length() && !s.text.endsWith("\n")) out += "\n";
  }
  File f = LittleFS.open(CONFIG_TMP, "w");
  if (!f) return false;
  size_t written = f.print(out);
  f.close();
  if (written != out.length()) {
    LittleFS.remove(CONFIG_TMP);
    return false;
  }
  if (!LittleFS.rename(CONFIG_TMP, CONFIG_FILE)) {
    LittleFS.remove(CONFIG_FILE);
    if (!LittleFS.rename(CONFIG_TMP, CONFIG_FILE)) return false;
  }
  if (LittleFS.exists(LEGACY_FILE))  LittleFS.remove(LEGACY_FILE);
  if (LittleFS.exists(LEGACY_STAMP)) LittleFS.remove(LEGACY_STAMP);
  return true;
}

// ── Execution ───────────────────────────────────────────────────────────────
void keyDown(uint16_t k) { if (k & RAW_FLAG) Keyboard.pressRaw(k & 0xFF);   else Keyboard.press(k); }
void keyUp(uint16_t k)   { if (k & RAW_FLAG) Keyboard.releaseRaw(k & 0xFF); else Keyboard.release(k); }

void mouseMove(int32_t x, int32_t y) {
  while (x != 0 || y != 0) {
    int8_t dx = constrain(x, -127, 127);
    int8_t dy = constrain(y, -127, 127);
    Mouse.move(dx, dy);
    x -= dx;
    y -= dy;
  }
}

void stopMacro() {
  runningSlot = -1;
  Keyboard.releaseAll();
  Mouse.release(MOUSE_ALL);
  setLed();
  Serial.println("@STATE idle");
}

bool startMacro(size_t slot) {
  if (runningSlot >= 0) stopMacro();
  if (slot >= slots.size() || slots[slot].program.empty()) return false;
  runningSlot = slot;
  pc          = 0;
  waitUntil   = millis();
  loopLeft.assign(slots[slot].program.size(), 0);
  setLed();
  Serial.printf("@STATE running %u\n", (unsigned)slot);
  return true;
}

void step() {
  const std::vector<Cmd>& program = slots[runningSlot].program;
  if (pc >= program.size()) { stopMacro(); return; }
  const Cmd& c = program[pc++];
  switch (c.type) {
    case C_TYPE:        Keyboard.print(c.text); break;
    case C_TAP:
      for (uint16_t k : c.keys) keyDown(k);
      delay(KEY_HOLD_MS);
      for (uint16_t k : c.keys) keyUp(k);
      break;
    case C_HOLD:        for (uint16_t k : c.keys) keyDown(k); break;
    case C_RELEASE:     for (uint16_t k : c.keys) keyUp(k); break;
    case C_RELEASE_ALL: Keyboard.releaseAll(); break;
    case C_DELAY:       waitUntil = millis() + c.a; break;
    case C_MOVE:        mouseMove(c.a, c.b); break;
    case C_CLICK:
      for (int i = 0; i < c.b; i++) {
        Mouse.press(c.a);
        delay(CLICK_HOLD_MS);
        Mouse.release(c.a);
        delay(30);
      }
      break;
    case C_MDOWN:       Mouse.press(c.a); break;
    case C_MUP:         Mouse.release(c.a); break;
    case C_SCROLL:      Mouse.move(0, 0, constrain(c.a, -127, 127)); break;
    case C_DO:          loopLeft[pc - 1] = c.a; break;
    case C_LOOP:
      if (c.a < 0) {
        if (slots[runningSlot].mode == M_ONCE) { stopMacro(); break; }
        pc = 0;
      }
      else if (program[c.a].a == 0 || --loopLeft[c.a] > 0) pc = c.a + 1;
      break;
  }
}

// ── Buttons ─────────────────────────────────────────────────────────────────
void pollButtons() {
  for (size_t i = 0; i < slots.size(); i++) {
    Slot& s = slots[i];
    int reading = digitalRead(s.pin);
    if (reading != s.lastReading) {
      s.lastReading  = reading;
      s.lastChangeMs = millis();
    }
    if ((millis() - s.lastChangeMs) <= DEBOUNCE_MS || reading == s.stableState) continue;
    s.stableState = reading;
    bool isRunning = runningSlot == (int)i;
    if (reading == LOW) {
      if (s.mode == M_ONCE)                     startMacro(i);  // restarts if running
      else if (isRunning && s.mode == M_TOGGLE) stopMacro();
      else if (!isRunning)                      startMacro(i);
    } else if (s.mode == M_HOLD && isRunning) {
      stopMacro();
    }
  }
}

// ── Serial protocol (used by web/index.html) ────────────────────────────────
//   @PING            -> @PONG macro-v2
//   @GET             -> @SAVED <time> (if known), @BEGIN,
//                       per slot: @SLOT <gpio> <toggle|hold|once> then its macro lines,
//                       @END
//   @PUT [time], then the same @SLOT blocks, @END
//                    -> @ERR <slot> <line> <msg>... then @OK or @FAIL
//                       (slot -1 = whole config, line 0 = the @SLOT line)
//                       Any other @command during an upload abandons it, and so
//                       does a pause longer than RX_TIMEOUT_MS.
//   @RUN [slot] / @STOP -> @STATE running <slot> | @STATE idle
String   rxLine;
bool     rxLineTooLong = false;
bool     receiving = false;
uint32_t rxLastMs  = 0;
std::vector<Slot> rxSlots;
size_t   rxBytes = 0;
String   rxStamp;
bool     rxOverflow = false;
bool     rxTooMany  = false;
bool     rxLongLine = false;
bool     rxOrphan   = false;  // macro text before the first @SLOT

void failPut(const char* msg) {
  receiving = false;
  rxSlots.clear();
  if (msg) Serial.printf("@ERR -1 0 %s\n", msg);
  Serial.println("@FAIL");
}

void finishPut() {
  if (rxOverflow) return failPut("macros too large");
  if (rxLongLine) return failPut("a line is longer than 1024 characters");
  if (rxTooMany) {
    Serial.printf("@ERR -1 0 at most %u pins\n", MAX_SLOTS);
    return failPut(nullptr);
  }
  bool ok = true;
  if (rxOrphan) { Serial.println("@ERR -1 0 macro text before the first @SLOT"); ok = false; }
  for (size_t i = 0; i < rxSlots.size(); i++) {
    Slot& s = rxSlots[i];
    if (!s.valid) {
      Serial.printf("@ERR %u 0 bad @SLOT line (needs <gpio> toggle|hold|once)\n", (unsigned)i);
      ok = false;
    } else if (!pinAllowed(s.pin)) {
      Serial.printf("@ERR %u 0 GPIO%u cannot be used\n", (unsigned)i, s.pin);
      ok = false;
    }
    for (size_t j = 0; j < i; j++) {
      if (s.valid && rxSlots[j].valid && rxSlots[j].pin == s.pin) {
        Serial.printf("@ERR %u 0 GPIO%u is used by another pin\n", (unsigned)i, s.pin);
        ok = false;
        break;
      }
    }
    if (!compile(s.text, s.program, i)) ok = false;
  }
  if (!ok) return failPut(nullptr);
  if (!saveConfig(rxSlots, rxStamp)) return failPut("flash write failed");
  receiving = false;
  if (runningSlot >= 0) stopMacro();
  for (const Slot& s : slots) pinMode(s.pin, INPUT);
  slots.swap(rxSlots);
  rxSlots.clear();
  savedAt = rxStamp;
  setupPins();
  Serial.printf("@OK saved %u pins\n", (unsigned)slots.size());
}

// Returns true if the line was consumed by the upload in progress.
bool receiveLine(const String& line, bool tooLong) {
  if (line == "@END") {
    finishPut();
    return true;
  }
  if (line.startsWith("@SLOT ")) {
    if (rxSlots.size() >= MAX_SLOTS) { rxTooMany = true; return true; }
    Slot s;
    if (!parseSlot(line.substring(6), s)) { s.pin = 255; s.valid = false; }
    rxSlots.push_back(s);
    return true;
  }
  if (line.startsWith("@")) {
    // Another command: the upload was cut off. @PUT starts a fresh one.
    if (line.startsWith("@PUT")) { receiving = false; rxSlots.clear(); }
    else failPut("upload interrupted");
    return false;
  }
  if (tooLong) rxLongLine = true;
  if (rxBytes + line.length() + 1 > MAX_MACRO) {
    rxOverflow = true;
  } else if (rxSlots.empty()) {
    if (line.length()) rxOrphan = true;
  } else if (!rxTooMany) {
    rxSlots.back().text += line;
    rxSlots.back().text += '\n';
    rxBytes += line.length() + 1;
  }
  return true;
}

void handleLine(const String& line, bool tooLong) {
  if (receiving) {
    rxLastMs = millis();
    if (receiveLine(line, tooLong)) return;
  }

  if (line == "@PING") {
    Serial.println("@PONG macro-v2");
  } else if (line == "@GET") {
    if (savedAt.length()) Serial.printf("@SAVED %s\n", savedAt.c_str());
    Serial.println("@BEGIN");
    for (const Slot& s : slots) {
      Serial.printf("@SLOT %u %s\n", s.pin, MODE_NAMES[s.mode]);
      Serial.print(s.text);
      if (s.text.length() && !s.text.endsWith("\n")) Serial.println();
    }
    Serial.println("@END");
  } else if (line == "@PUT" || line.startsWith("@PUT ")) {
    if (runningSlot >= 0) stopMacro();
    receiving  = true;
    rxLastMs   = millis();
    rxOverflow = false;
    rxTooMany  = false;
    rxLongLine = false;
    rxOrphan   = false;
    rxBytes    = 0;
    rxSlots.clear();
    rxStamp    = line.substring(4);
    rxStamp.trim();
  } else if (line == "@RUN" || line.startsWith("@RUN ")) {
    int32_t slot = 0;
    bool ok = line.length() <= 4 || parseInt(line.substring(5), slot);
    if (!ok || slot < 0 || !startMacro(slot)) Serial.println("@STATE idle");
  } else if (line == "@STOP") {
    if (runningSlot >= 0) stopMacro();
  }
}

void pollSerial() {
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\r') continue;
    if (ch == '\n') {
      handleLine(rxLine, rxLineTooLong);
      rxLine = "";
      rxLineTooLong = false;
    } else if (rxLine.length() < MAX_LINE) {
      rxLine += ch;
    } else {
      rxLineTooLong = true;
    }
  }
  if (receiving && millis() - rxLastMs > RX_TIMEOUT_MS) {
    failPut("upload timed out");
    rxLine = "";
    rxLineTooLong = false;
  }
}

// ── Main ────────────────────────────────────────────────────────────────────
void setup() {
  Serial.setRxBufferSize(4096);  // default 256 drops bytes during @PUT
  Serial.begin(115200);
  Keyboard.begin();
  Mouse.begin();
  USB.begin();
  if (!LittleFS.begin(true)) Serial.println("LittleFS mount failed");
  loadConfig();
  setLed();
}

void loop() {
  pollSerial();

  if (receiving) { delay(1); return; }  // keep reading the upload, nothing else

  pollButtons();

  if (runningSlot >= 0 && (int32_t)(millis() - waitUntil) >= 0) step();
  else delay(1);
}
