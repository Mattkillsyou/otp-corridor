// The tunnel show's trigger: any Arduino on USB to the iMac, sending the line "T" when someone reaches the spot.
// In the show panel, SETUP > TRIGGER > CONNECT TRIGGER, then pick the Arduino once.
//
// Wire one or both:
//   HC-SR04 ultrasonic sensor: VCC to 5V, GND to GND, TRIG to pin 9, ECHO to pin 10. Aim it across the walkway at
//     waist height.
//   A mat, a switch, a break-beam receiver or a PIR: its output to pin 2, and GND to GND.
//
// The Serial Monitor (9600 baud) shows the distance the HC-SR04 reads: close it before connecting the show.

const int TRIG_PIN = 9, ECHO_PIN = 10, SWITCH_PIN = 2;
const int NEAR_CM = 120;              // someone is there when the HC-SR04 reads closer than this: set it about 20 cm
                                      // under the distance it reads to the far wall
const int SWITCH_ON = LOW;            // LOW for a mat or a switch; HIGH for a break-beam receiver or a PIR
const unsigned long REARM_MS = 1500;  // nobody there this long before it fires again

int readCm() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  unsigned long us = pulseIn(ECHO_PIN, HIGH, 30000);  // 0: no echo, or no sensor
  return us / 58;
}

void setup() {
  Serial.begin(9600);
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(SWITCH_PIN, INPUT_PULLUP);
}

void loop() {
  static int near = 0, shown = -100;
  static bool there = true;           // nothing fires in the first REARM_MS after a reset
  static unsigned long seen = 0;
  int cm = readCm();
  near = cm > 0 && cm < NEAR_CM ? near + 1 : 0;  // two readings in a row: one stray echo is not a person
  bool now = near >= 2 || digitalRead(SWITCH_PIN) == SWITCH_ON;
  if (now && !there) Serial.println("T");
  if (now) seen = millis();
  there = now || millis() - seen < REARM_MS;
  if (abs(cm - shown) > 3) {
    Serial.print(cm);
    Serial.println(" cm");
    shown = cm;
  }
  delay(60);
}
