// Portal corridor chase lights, 147 N Avenue 18.
// An Arduino Mega 2560 switches one relay per pair of bulb cans; both cans of a pair plug into its relay.
// Pair 1 (nearest the Tree Door) is on pin 22, pair 2 on pin 23, and so on.
// Each relay's control input on its pin, its control ground to GND.
//
// Knob on A0: step time, 0.3 to 1.5 s (in sparkle mode, how long each flash lasts). Set it to 0.57 s.
// Knob on A1: dark time between runs, 0 to 6 s. Set it to 3 s.
// Switch from pin 2 to GND: sparkle instead of chase.
// Switch from pin 3 to GND: every pair on. Leave it unwired with 500 W lamps: 16 cans at full is 67 A.

const byte POSITIONS = 8;    // pairs on the plan, counted from the Tree Door
const byte FIRST_PIN = 22;   // pins 22, 23, 24 ... one per position
const byte LIT = 2;          // positions lit at once as a run moves down the corridor
const byte SPARKLE_PIN = 2;
const byte ALL_ON_PIN = 3;
static_assert(FIRST_PIN + POSITIONS - 1 <= 53, "The Mega has pins 22 to 53: 32 positions at most");

void setup() {
  for (byte i = 0; i < POSITIONS; i++) {
    pinMode(FIRST_PIN + i, OUTPUT);
    digitalWrite(FIRST_PIN + i, LOW);
  }
  pinMode(SPARKLE_PIN, INPUT_PULLUP);
  pinMode(ALL_ON_PIN, INPUT_PULLUP);
  randomSeed(analogRead(A5));
}

unsigned long knob(byte pin, unsigned long lo, unsigned long hi) {
  return map(analogRead(pin), 0, 1023, lo, hi);
}

void setAll(byte level) {
  for (byte i = 0; i < POSITIONS; i++) digitalWrite(FIRST_PIN + i, level);
}

void loop() {
  unsigned long now = millis();
  unsigned long step = knob(A0, 300, 1500);

  if (digitalRead(ALL_ON_PIN) == LOW) {
    setAll(HIGH);
    return;
  }

  if (digitalRead(SPARKLE_PIN) == LOW) {
    // sparkle: about one position in five lights up for each flash, chosen at random
    static unsigned long lastFlash = 0;
    if (now - lastFlash >= step) {
      for (byte i = 0; i < POSITIONS; i++) digitalWrite(FIRST_PIN + i, random(100) < 20 ? HIGH : LOW);
      lastFlash = now;
    }
    return;
  }

  // chase: a run of LIT positions moves from the Tree Door toward the face, one position per step,
  // then the corridor stays dark for the gap. The knobs only set how long the next step or gap lasts,
  // so a wobbly knob can never make the run jump. Unsigned subtraction survives millis() rolling over.
  static unsigned long last = 0, wait = 0;
  static int head = -1;  // -1 = dark
  if (now - last >= wait) {
    last = now;
    if (++head >= POSITIONS + LIT - 1) head = -1;
    wait = head < 0 ? knob(A1, 0, 6000) : step;
  }
  // write every pass, so leaving sparkle or all-on shows the chase at once
  for (byte i = 0; i < POSITIONS; i++)
    digitalWrite(FIRST_PIN + i, head >= i && head < i + LIT ? HIGH : LOW);
}
