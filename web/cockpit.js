// cockpit.js - the MGU demo's driver's seat: the steering wheel, the pedals and the centre console (the gear selector
// with its buttons, the iDrive controller), drawn as the car has them laid out (original drawings: no maker's marks).
// They show what the car's values say (the steering angle, the accelerator, braking, the indicators, the gear, the
// drive mode, the engine) and what the controller does (turns, pushes, presses), whoever does it: the mouse wheel or
// keys over the centre display, or these drawings themselves. Each can be used too: drag the wheel, press the pedals,
// move the lever, press P, the drive modes and START/STOP, turn, push and press the controller, its HOME and BACK.
const NS = 'http://www.w3.org/2000/svg';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/* ---------------- the drawings (viewBox units; each turns or moves about its own centre) ---------------- */
const WHEEL = `
<svg class="ck-svg g20-wheel-svg" viewBox="-150 -110 300 220" aria-label="G20 전기형 M 스포츠 핸들 및 좌우 레버">
  <defs>
    <linearGradient id="stalkShaft" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#51565b"/><stop offset=".13" stop-color="#2c3035"/><stop offset=".45" stop-color="#1b1d21"/><stop offset=".78" stop-color="#111316"/><stop offset="1" stop-color="#07090b"/>
    </linearGradient>
    <linearGradient id="stalkGrip" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#656a70"/><stop offset=".10" stop-color="#383c41"/><stop offset=".38" stop-color="#24272c"/><stop offset=".8" stop-color="#15181c"/><stop offset="1" stop-color="#080a0c"/>
    </linearGradient>
    <radialGradient id="stalkTip" cx=".22" cy=".22" r=".9">
      <stop stop-color="#45494e"/><stop offset=".72" stop-color="#202328"/><stop offset="1" stop-color="#0d0f12"/>
    </radialGradient>
  </defs>
  <!-- (1.35.0) Stalks live on the steering column, behind the rotating rim. They are deliberately not children of ck-rot. -->
  <!-- (1.37.1) the left lever turns about its column end: up while the right indicator is on, down while the left one is -->
  <g class="ck-lever-l">
  <g class="ck-column-stalks" transform="translate(0 -10.2) scale(1 .70)" stroke-linejoin="round" aria-hidden="true">
    <path d="M-58 -20Q-78 -18 -97 -25L-116 -32 -115 -47 -89 -38Q-72 -32 -58 -33Z" fill="url(#stalkShaft)" stroke="#101216" stroke-width="1"/>
    <path d="M-138 -50Q-142 -50 -143 -45L-143 -23Q-143 -19 -139 -18L-107 -18Q-103 -19 -103 -23L-104 -43Q-105 -48 -110 -49Z" fill="url(#stalkGrip)" stroke="#090b0e" stroke-width="1.2"/>
    <path d="M-135 -49L-111 -48Q-106 -48 -106 -44" fill="none" stroke="#8b9299" stroke-opacity=".65" stroke-width=".65"/>
    <path d="M-128 -49V-19M-130 -49V-19" stroke="#090b0d" stroke-width=".8"/>
  </g>
  </g>
  <g class="ck-column-stalks" transform="translate(0 -10.2) scale(1 .70)" stroke-linejoin="round" aria-hidden="true">
    <path d="M58 -33Q73 -32 89 -38L115 -47 116 -32 97 -25Q78 -18 58 -20Z" fill="url(#stalkShaft)" stroke="#101216" stroke-width="1"/>
    <path d="M108 -49L138 -50Q143 -50 143 -45V-23Q143 -19 139 -18H109Q104 -19 104 -23V-43Q104 -48 108 -49Z" fill="url(#stalkGrip)" stroke="#090b0e" stroke-width="1.2"/>
    <path d="M110 -48L138 -49" stroke="#8b9299" stroke-opacity=".64" stroke-width=".65"/>
    <path d="M130 -49V-19M133 -49V-19M137 -49V-19" stroke="#090b0d" stroke-width=".9"/>
    <path d="M109 -39Q117 -43 125 -39L123 -30H111Z M117 -30L122 -40" fill="none" stroke="#ced4d9" stroke-width="1.1" stroke-linecap="round"/>
    <text x="117" y="-23.2" text-anchor="middle" font-family="system-ui,sans-serif" font-size="5.2" font-weight="650" fill="#c6ccd2">AUTO</text>
  </g>
  <g class="ck-rot" data-part="wheel">
    <image href="assets/g20-wheel.png" x="-106" y="-106" width="212" height="212" preserveAspectRatio="xMidYMid meet"/>
    <!-- This real-looking photo is the rotating rim/pad, not a static background: the left cruise button is a live hit region. -->
    <g class="ck-cruise-key" data-cruise="resume" role="button" tabindex="0" aria-label="크루즈 다시 시작 / 해제"><path class="ck-cruise-hit" d="M-80 -4.4 L-64.5 -5.3 V3.5 L-80 4.1Z"/><title>RES/CANCEL — 다시 시작 / 해제</title></g>
    <g class="ck-cruise-key" data-cruise="minus" role="button" tabindex="0" aria-label="크루즈 설정 속도 낮추기"><rect class="ck-cruise-hit" x="-80.5" y="4.8" width="10.5" height="8" rx="1.6"/><title>−1 km/h (Shift+클릭 −10)</title></g>
    <g class="ck-cruise-key" data-cruise="set" role="button" tabindex="0" aria-label="현재 속도로 크루즈 설정"><rect class="ck-cruise-hit" x="-69.5" y="4.7" width="10.8" height="8.4" rx="1.6"/><title>SET — 현재 속도로 설정</title></g>
    <g class="ck-cruise-key" data-cruise="plus" role="button" tabindex="0" aria-label="크루즈 설정 속도 높이기"><rect class="ck-cruise-hit" x="-58" y="4.6" width="10.9" height="8.6" rx="1.6"/><title>+1 km/h (Shift+클릭 +10)</title></g>
    <g class="ck-cruise-key" data-cruise="gap" role="button" tabindex="0" aria-label="차간거리 단계 조절"><path class="ck-cruise-hit" d="M-56.8 14.1 L-45.6 14.6 L-44.4 23.2 Q-49 24.1 -56.1 23.5Z"/><title>차간거리 1 → 2 → 3 → 4 → 1 (Shift 역순)</title></g>
    <!-- (1.40.4) the steering wheel heating: the photo's own empty key at the lower spoke's foot, where the car has it -->
    <g class="ck-heat ck-cruise-key" data-cruise="heat" role="button" tabindex="0" aria-label="핸들 열선 켜기/끄기" aria-pressed="false">
      <rect class="ck-cruise-hit" x="-6.4" y="86.8" width="12.8" height="6.3" rx="1.2"/>
      <g class="ck-heat-ico" fill="none" stroke-width=".42" stroke-linecap="round">
        <circle cx="-.6" cy="91" r="1.35"/><path d="M-1.95 90.9h2.7M-.6 91v1.3"/>
        <path d="M-1.7 89.1q-.45-.4 0-.8t0-.8M-.6 89.1q-.45-.4 0-.8t0-.8M.5 89.1q-.45-.4 0-.8t0-.8"/>
      </g>
      <rect class="ck-heat-led" x="3.4" y="88.7" width=".8" height="2.6" rx=".4"/><title>핸들 열선 켜기 / 끄기</title>
    </g>
    <g class="ck-sa ck-cruise-key" data-btn="semi" data-cruise="assist" role="button" tabindex="0" aria-label="크루즈 및 조향 보조 켜기/끄기">
      <rect class="ck-sa-face" x="-68.7" y="14.0" width="11.4" height="9.2" rx="2.6"/>
      <rect class="ck-sa-led" x="-67" y="13.2" width="8.8" height="1.2" rx=".6"/>
      <g class="ck-sa-ico" fill="none" stroke-width="1.05" stroke-linecap="round">
        <circle cx="-62.6" cy="18.6" r="3.4"/><path d="M-66 18.6h6.8M-62.6 18.6v3.3"/>
      </g>
    </g>
  </g>
  <!-- Fixed hit regions are above the image only at the exposed ends. -->
  <g class="ck-lever-l">
  <g class="ck-stalk-key ck-turn-stalk" data-stalk="turn" role="slider" tabindex="0" aria-label="방향지시등 레버" aria-orientation="vertical" aria-valuemin="-1" aria-valuemax="1" aria-valuenow="0" aria-valuetext="꺼짐">
    <title>방향지시등 레버: 위로 밀기/상단 클릭 — 오른쪽, 아래로 밀기/하단 클릭 — 왼쪽, 중앙 클릭 — 끄기</title>
    <rect class="ck-stalk-hit" x="-126" y="-47" width="22" height="26" rx="4"/>
    <g class="ck-turn-btn" data-turn="right" aria-hidden="true" pointer-events="none">
      <rect class="ck-turn-face" x="-126" y="-45" width="13" height="10" rx="2" fill="url(#stalkTip)"/>
      <path class="ck-turn-arrow" d="M-124 -40h9m-3 -3 3 3-3 3"/>
    </g>
    <g class="ck-turn-btn" data-turn="left" aria-hidden="true" pointer-events="none">
      <rect class="ck-turn-face" x="-126" y="-33" width="13" height="10" rx="2" fill="url(#stalkTip)"/>
      <path class="ck-turn-arrow" d="M-115 -28h-9m3 -3-3 3 3 3"/>
    </g>
  </g>
  <g class="ck-stalk-key ck-bc-key" data-stalk="bc" role="button" tabindex="0" aria-label="BC 버튼 (누르고 있기)" aria-pressed="false">
    <title>BC — 짧게 누르기 또는 길게 누르기</title>
    <rect class="ck-stalk-hit" x="-146" y="-45.5" width="19.5" height="23" rx="4"/>
    <rect class="ck-bc-face" transform="translate(0 -10.2) scale(1 .70)" x="-143.1" y="-48.9" width="14.2" height="29.8" rx="4.1" fill="url(#stalkTip)" stroke="#656b72" stroke-width=".65"/>
    <text class="ck-bc-print" x="-136" y="-31.3" font-family="system-ui,sans-serif" font-size="8" font-weight="700" text-anchor="middle" fill="#f3f5f6">BC</text>
  </g>
  </g>
</svg>`;

const PEDALS = `
<svg class="ck-svg" viewBox="0 0 200 180" aria-label="페달">
  <defs>
    <linearGradient id="ckRubber" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1a1d21"/><stop offset=".5" stop-color="#2c3037"/><stop offset="1" stop-color="#1a1d21"/></linearGradient>
    <linearGradient id="ckAlu" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#505860"/><stop offset=".08" stop-color="#adb6bf"/><stop offset=".20" stop-color="#727c85"/><stop offset=".5" stop-color="#cdd4da"/><stop offset=".78" stop-color="#8b959f"/><stop offset=".96" stop-color="#d9e0e5"/><stop offset="1" stop-color="#585f67"/></linearGradient>
    <pattern id="ckPedalBrush" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 .5h4M0 2.5h4" stroke="#141c23" stroke-opacity=".20" stroke-width=".5"/><path d="M0 1.6h4" stroke="#fff" stroke-opacity=".21" stroke-width=".5"/></pattern>
  </defs>
  <rect x="0" y="160" width="200" height="20" fill="#0d0f12"/>
  <!-- the brake: hanging from above -->
  <g class="ck-brake">
    <rect x="56" y="0" width="8" height="62" fill="#2a2e34"/>
    <g class="ck-mv">
      <rect x="18" y="56" width="84" height="58" rx="10" fill="url(#ckAlu)" stroke="#0b0c0e"/>
      <rect x="19" y="57" width="82" height="56" rx="9" fill="url(#ckPedalBrush)"/><g fill="#111519"><rect x="26" y="66" width="68" height="5" rx="2.5"/><rect x="26" y="78" width="68" height="5" rx="2.5"/><rect x="26" y="90" width="68" height="5" rx="2.5"/><rect x="26" y="102" width="68" height="5" rx="2.5"/></g>
    </g>
  </g>
  <!-- the accelerator: standing on the floor, hinged at its foot -->
  <g class="ck-accel">
    <g class="ck-mv">
      <rect x="124" y="30" width="50" height="130" rx="9" fill="url(#ckAlu)" stroke="#0b0c0e"/>
      <rect x="125" y="31" width="48" height="128" rx="8" fill="url(#ckPedalBrush)"/><g fill="#111519"><rect x="131" y="42" width="36" height="4" rx="2"/><rect x="131" y="56" width="36" height="4" rx="2"/><rect x="131" y="70" width="36" height="4" rx="2"/><rect x="131" y="84" width="36" height="4" rx="2"/><rect x="131" y="98" width="36" height="4" rx="2"/><rect x="131" y="112" width="36" height="4" rx="2"/><rect x="131" y="126" width="36" height="4" rx="2"/><rect x="131" y="140" width="36" height="4" rx="2"/></g>
    </g>
    <rect x="132" y="156" width="34" height="8" rx="3" fill="#2a2e34"/>
  </g>
</svg>`;

// the centre console: the gear selector and its buttons (left), the iDrive controller (right), as the car's are laid
// out (an original drawing: the layout and the labels only)
// G20 pre-facelift instrument panel: photo-based material surface with separate live selector and rotary control.
// The view is deliberately foreshortened, like the panel seen from the driver's face, so it fits beneath the air vents.
const KX = 442, KY = 140, KNOB_SX = 1.30, KNOB_SY = .69;
const CONSOLE = `
<svg class="ck-svg g20-console-svg" viewBox="0 0 620 455" aria-label="G20 전기형 센터 콘솔: 기어와 iDrive 컨트롤러">
  <!-- Maintain one coordinate system for controls, but restore the physical fore-aft panel proportions. -->
  <svg class="g20-console-inner" x="0" y="0" width="620" height="455" viewBox="0 0 620 300" preserveAspectRatio="none" overflow="visible">
  <defs>
    <radialGradient id="g20KnobCap" cx="39%" cy="21%" r="83%"><stop stop-color="#4a5056"/><stop offset=".19" stop-color="#30363b"/><stop offset=".73" stop-color="#101317"/><stop offset="1" stop-color="#050709"/></radialGradient>
    <linearGradient id="g20KnobMetal" x2="0" y2="1"><stop stop-color="#c5c8ca"/><stop offset=".15" stop-color="#eff2f4"/><stop offset=".42" stop-color="#6b747d"/><stop offset=".63" stop-color="#c5ced5"/><stop offset=".9" stop-color="#444c54"/><stop offset="1" stop-color="#aeb3b7"/></linearGradient>
    <linearGradient id="g20StartButton" x2="0" y2="1"><stop stop-color="#555a60"/><stop offset=".17" stop-color="#181c20"/><stop offset=".73" stop-color="#0d1115"/><stop offset="1" stop-color="#33383e"/></linearGradient>
    <pattern id="g20Knurl" width="3.5" height="3.5" patternUnits="userSpaceOnUse"><path d="M-1 1L1-1M0 3.5L3.5 0M2.5 4.5L4.5 2.5M0 0L3.5 3.5" stroke="#1e242a" stroke-width=".8"/><path d="M1 2l1-1" stroke="#e5ebf1" stroke-width=".55" opacity=".68"/></pattern>
  </defs>
  <!-- The source art has transparent margins; this nested viewBox frames its physical panel without processing the raster. -->
  <svg x="0" y="0" width="620" height="300" viewBox="443 0 887 887" preserveAspectRatio="none" overflow="hidden"><image href="assets/g20-console.png" width="1774" height="887" preserveAspectRatio="none"/></svg>
  <g class="ck-btns g20-keys" font-family="system-ui, sans-serif" font-size="11" font-weight="600" text-anchor="middle">
    <g class="ck-btn" data-btn="dsc" transform="translate(78 56)"><rect class="hit-area" x="-34" y="-12" width="68" height="24" rx="4"/><text y="4">DSC OFF</text></g>
    <g class="ck-btn off" data-btn="park" transform="translate(78 85)"><rect class="hit-area" x="-34" y="-12" width="68" height="24" rx="4"/><text y="4">P ASSIST</text></g>
    <g class="ck-btn off" data-btn="cam" transform="translate(78 111)"><rect class="hit-area" x="-34" y="-12" width="68" height="24" rx="4"/><text y="4">CAMERA</text></g>
    <g class="ck-btn ck-start" data-btn="start" transform="translate(80 147)">
      <ellipse rx="31" ry="16" fill="url(#g20KnobMetal)" stroke="#171b20" stroke-width="1"/><ellipse class="ck-lamp" rx="27" ry="13" fill="url(#g20StartButton)"/>
      <text y="-4" font-size="8.5">START</text><text y="3.5" font-size="7.1">ENGINE</text><text y="11" font-size="8.2">STOP</text>
    </g>
    <g class="ck-btn ck-mode" data-btn="SPORT" transform="translate(82 181)"><rect class="hit-area" x="-35" y="-12" width="70" height="24" rx="4"/><rect class="ck-led" x="-33" y="-2" width="4" height="4" rx="1.5"/><text x="3" y="4">SPORT</text></g>
    <g class="ck-btn ck-mode" data-btn="COMFORT" transform="translate(84 208)"><rect class="hit-area" x="-35" y="-12" width="70" height="24" rx="4"/><rect class="ck-led" x="-33" y="-2" width="4" height="4" rx="1.5"/><text x="3" y="4">COMFORT</text></g>
    <g class="ck-btn ck-mode" data-btn="ECO PRO" transform="translate(86 233)"><rect class="hit-area" x="-35" y="-12" width="70" height="24" rx="4"/><rect class="ck-led" x="-33" y="-2" width="4" height="4" rx="1.5"/><text x="3" y="4">ECO PRO</text></g>
    <g class="ck-btn ck-epb" data-btn="epb" transform="translate(176 266)"><rect class="hit-area" x="-69" y="-17" width="138" height="34" rx="5"/><circle r="10" fill="none" stroke-width="1.8"/><path d="M-14 -6q-5 6 0 12M14 -6q5 6 0 12" fill="none" stroke="currentColor" stroke-width="1.3" opacity=".75"/><text y="4.6" font-size="12.5">P</text></g>
    <g class="ck-btn ck-hold" data-btn="autoh" transform="translate(288 266)"><rect class="hit-area" x="-33" y="-17" width="66" height="34" rx="5"/><rect class="ck-led" x="-26" y="-2" width="4" height="4" rx="1.3"/><text x="4" y="4">AUTO H</text></g>
    <g class="ck-btn off" data-btn="media" transform="translate(366 54)"><rect class="hit-area" x="-38" y="-18" width="76" height="36" rx="5"/><text y="4">MEDIA</text></g>
    <g class="ck-btn" data-btn="home" transform="translate(442 54)"><rect class="hit-area" x="-35" y="-18" width="70" height="36" rx="5"/><text y="4">HOME</text></g>
    <g class="ck-btn off" data-btn="map" transform="translate(517 43)"><rect class="hit-area" x="-34" y="-12" width="68" height="24" rx="4"/><text y="4">MAP</text></g>
    <path d="M487 54H549" stroke="#08090b" stroke-width="1"/>
    <g class="ck-btn off" data-btn="nav" transform="translate(517 64)"><rect class="hit-area" x="-34" y="-10" width="68" height="20" rx="4"/><text y="4">NAV</text></g>
    <g class="ck-btn" data-btn="back" transform="translate(365 221)"><rect class="hit-area" x="-38" y="-19" width="76" height="38" rx="5"/><text y="4">BACK</text></g>
    <g class="ck-btn off" data-btn="tel" transform="translate(442 222)"><rect class="hit-area" x="-35" y="-19" width="70" height="38" rx="5"/><text y="4">TEL</text></g>
    <g class="ck-btn off" data-btn="option" transform="translate(517 221)"><rect class="hit-area" x="-35" y="-19" width="70" height="38" rx="5"/><text y="4">OPTION</text></g>
  </g>
  <!-- Selector travels independently. The P and gear glyphs are drawn on its face, not baked into the image. -->
  <ellipse cx="207" cy="193" rx="55" ry="20" fill="#030506" opacity=".78"/>
  <g class="ck-lever">
    <image href="assets/g20-gear.png" x="141" y="21" width="136" height="191" preserveAspectRatio="xMidYMid meet"/>
    <g class="ck-pbtn"><rect x="191" y="43" width="33" height="20" rx="5" fill="#202329" stroke="#899197" stroke-width=".8"/><text x="207.5" y="57.5" font-family="system-ui, sans-serif" font-size="14" font-weight="700" text-anchor="middle">P</text></g>
    <g class="g20-shift-print" font-family="system-ui, sans-serif" font-weight="700" font-size="14" text-anchor="middle">
      <g class="ck-g" data-g="R"><rect class="shift-hit" x="193" y="67" width="29" height="21" rx="3"/><text x="207.5" y="83">R</text></g>
      <g class="ck-g" data-g="N"><rect class="shift-hit" x="193" y="90" width="29" height="21" rx="3"/><text x="207.5" y="106">N</text></g>
      <g class="ck-g" data-g="D"><rect class="shift-hit" x="193" y="113" width="29" height="21" rx="3"/><text x="207.5" y="129">D</text></g>
      <path d="M198 87H217M198 110H217" stroke="#68727c" stroke-opacity=".72" stroke-width=".65"/>
    </g>
  </g>
  <g class="g20-shift-side" transform="translate(13 0)" font-family="system-ui, sans-serif" font-weight="650" text-anchor="middle">
    <g class="ck-g ck-gm" data-g="-"><rect class="shift-hit" x="111" y="106" width="28" height="22" rx="4"/><text x="125" y="122" font-size="15">−</text></g>
    <g class="ck-g" data-g="S"><rect class="shift-hit" x="111" y="130" width="28" height="20" rx="4"/><text x="125" y="144" font-size="10">M/S</text></g>
    <g class="ck-g ck-gm" data-g="+"><rect class="shift-hit" x="111" y="151" width="28" height="22" rx="4"/><text x="125" y="167" font-size="15">+</text></g>
  </g>
  <g class="ck-turn" transform="translate(${KX} ${KY}) scale(${KNOB_SX} ${KNOB_SY})">
    <path class="cw" d="M 30 -76 A 82 82 0 0 1 76 -30" fill="none" stroke="#3d9cff" stroke-width="4" stroke-linecap="round"/><path class="cw" d="M 79 -19 L 82 -35 L 68 -31 Z" fill="#3d9cff"/>
    <path class="ccw" d="M -30 -76 A 82 82 0 0 0 -76 -30" fill="none" stroke="#3d9cff" stroke-width="4" stroke-linecap="round"/><path class="ccw" d="M -79 -19 L -82 -35 L -68 -31 Z" fill="#3d9cff"/>
  </g>
  <g transform="translate(${KX} ${KY})">
    <g class="ck-knob">
      <g transform="scale(${KNOB_SX} ${KNOB_SY})">
        <circle r="75" cy="4" fill="#040609" stroke="#444e57" stroke-width=".8"/>
        <g class="ck-rot" data-part="knob"><circle r="70" fill="url(#g20KnobMetal)"/><circle r="65.5" fill="none" stroke="url(#g20Knurl)" stroke-width="8"/><circle r="69.7" fill="none" stroke="#f1f2f3" stroke-opacity=".72" stroke-width=".8"/><circle r="61" fill="#11151a" stroke="#8a9098" stroke-width=".7"/></g>
        <circle class="ck-pad" r="57.5" fill="url(#g20KnobCap)" stroke="#090c0f" stroke-width="1.4"/>
        <path d="M-45 -34A56 56 0 0 1 44 -34" stroke="#adb3b7" stroke-opacity=".3" fill="none" stroke-width="1.2"/>
        <g class="ck-arrows"><path data-dir="N" d="M -9 -33 L 0 -42 L 9 -33"/><path data-dir="S" d="M -9 33 L 0 42 L 9 33"/><path data-dir="W" d="M -33 -9 L -42 0 L -33 9"/><path data-dir="E" d="M 33 -9 L 42 0 L 33 9"/></g>
        <circle class="ck-dot" r="3" fill="#555d66"/>
      </g>
    </g>
  </g>
  </svg>
</svg>`;

export function makeCockpit({ $, el, ctl, manualSet, send, car, bindBc }) {
  const box = $('#cockpit');
  const card = (cls, title, svg, foot) => el('div', { className: 'ck-card ' + cls }, el('div', { className: 'ck-title', textContent: title }), el('div', { className: 'ck-draw', innerHTML: svg }), foot);
  const wheelOut = el('span', { className: 'ck-val' }), pedalOut = el('span', { className: 'ck-val' }), ctlOut = el('span', { className: 'ck-val' }), gearOut = el('span', { className: 'ck-val ck-gearout' });
  const wheelCard = card('ck-wheel', '핸들', WHEEL, el('div', { className: 'ck-foot' }, wheelOut));
  const turnStalk = wheelCard.querySelector('[data-stalk="turn"]');
  const indL = wheelCard.querySelector('[data-turn="left"]'), indR = wheelCard.querySelector('[data-turn="right"]');
  const levers = wheelCard.querySelectorAll('.ck-lever-l');
  const leverAt = (up, down) => levers.forEach((g) => { g.classList.toggle('up', up); g.classList.toggle('down', down); });
  bindBc(wheelCard.querySelector('[data-stalk="bc"]'));
  const pedalCard = card('ck-pedals', '페달', PEDALS, el('div', { className: 'ck-foot' }, pedalOut));
  const ctlCard = card('ck-ctl', '센터 콘솔', CONSOLE, el('div', { className: 'ck-foot' }, gearOut, el('span', { className: 'ck-sep', textContent: '|' }), ctlOut));
  ctlCard.querySelector('.ck-title').title = '센터 콘솔 · 기어 · iDrive 컨트롤러';
  box.replaceChildren(wheelCard, pedalCard, ctlCard);

  const wheelSA = wheelCard.querySelector('.ck-sa');
  const cruiseKeys = [...wheelCard.querySelectorAll('.ck-cruise-key')];
  const accSupported = () => Number.isInteger((car.extra || {}).assistGap) && !!(car.world && car.world.demoAccGap);
  const accCurrent = () => Number((car.extra || {}).assist) || 0;
  const nearestLegacy = (n) => [60, 90, 120].reduce((a, b) => Math.abs(b - n) < Math.abs(a - n) ? b : a);
  const setSpeed = (n) => accSupported() ? clamp(Math.round(n), 30, 210) : nearestLegacy(n);
  const resumeSpeed = () => accSupported() ? setSpeed(Number((car.extra || {}).assistResume) || Number(car.v.speed) || 60) : nearestLegacy(Number(car.v.speed) || 60);
  const wheelRot = wheelCard.querySelector('.ck-rot'), knob = ctlCard.querySelector('.ck-knob'), knobRot = ctlCard.querySelector('.ck-knob .ck-rot');
  const lever = ctlCard.querySelector('.ck-lever');
  const accel = pedalCard.querySelector('.ck-accel .ck-mv'), brake = pedalCard.querySelector('.ck-brake .ck-mv');
  const K = { angle: 0, tilt: null, press: false, turnT: null, autoH: false, hand: { steer: null, pedal: null, brake: null } };

  /* ---------------- what the car says ---------------- */
  function veh() {
    const v = car.v, x = car.extra || {};
    const steer = K.hand.steer !== null ? K.hand.steer : Number(v.steer) || 0;
    wheelRot.style.transform = `rotate(${steer}deg)`;
    wheelOut.textContent = '조향각 ' + (steer > 0 ? '+' : '') + Math.round(steer) + '°' + (Math.abs(steer) < 3 ? ' (직진)' : steer < 0 ? ' (왼쪽)' : ' (오른쪽)');
    wheelSA.classList.toggle('on', ((x.adas && x.adas.stw) || 'off') !== 'off');
    const heatKey = wheelCard.querySelector('[data-cruise="heat"]');
    heatKey.classList.toggle('on', !!x.wheelHeat); heatKey.setAttribute('aria-pressed', String(!!x.wheelHeat));
    const gapKey = wheelCard.querySelector('[data-cruise="gap"]');
    gapKey.classList.toggle('disabled', !accSupported());
    gapKey.setAttribute('aria-disabled', String(!accSupported()));
    gapKey.classList.toggle('gap-selected', accSupported() && !!x.assistGapControl && accCurrent() > 0);
    if (accCurrent() > 0) wheelOut.textContent += ` · ACC ${accCurrent()} km/h` + (accSupported() ? ` · 거리 ${x.assistGap}` : '');
    if (((x.adas && x.adas.stw) || 'off') !== 'off') wheelOut.textContent += ' · 반자율 켬';
    const ind = x.indicator || 'off';
    indL.classList.toggle('on', ind === 'left' || ind === 'both'); indR.classList.toggle('on', ind === 'right' || ind === 'both');
    if (!turnStalk.classList.contains('held')) leverAt(ind === 'right', ind === 'left');
    turnStalk.setAttribute('aria-valuenow', ind === 'left' ? '-1' : ind === 'right' ? '1' : '0');
    turnStalk.setAttribute('aria-valuetext', ({left:'왼쪽', right:'오른쪽', both:'비상등', off:'꺼짐'})[ind] || '꺼짐');
    // (1.31.0) on the car's beat (lit 335 ms of 638), in step with the lamp: the blink's place from when the stalk went
    const beat = '-' + (((Date.now() - (car.indAt || 0)) % 638 + 638) % 638) + 'ms';
    indL.style.animationDelay = beat; indR.style.animationDelay = beat;
    const p = K.hand.pedal !== null ? K.hand.pedal : clamp(Number(v.pedal) || 0, 0, 100);
    // (braking: the hand's, or the drive's: slowing down with the accelerator up)
    const b = K.hand.brake !== null ? K.hand.brake : car.mode === 'auto' ? (car.phase === 'brake' ? 0.7 : 0) : clamp(-(Number(v.gLong) || 0) / 0.9, 0, 1) * (p < 1 ? 1 : 0);
    accel.style.transform = `scaleY(${1 - 0.28 * p / 100})`;
    accel.style.filter = `brightness(${1 - 0.35 * p / 100})`;
    brake.style.transform = `translateY(${b * 22}px) scale(${1 - 0.06 * b})`;
    brake.style.filter = `brightness(${1 - 0.35 * b})`;
    pedalOut.textContent = '가속 ' + Math.round(p) + '%' + (b > 0.05 ? ' · 브레이크' : '') + (car.mode === 'auto' ? ' · 자동 주행' : '');
    // the console: the gear lit, the drive mode's light, the engine (running: START/STOP lit), the parking brake (in P)
    const st = String(v.stage || 'P'), mode = String(v.driveMode || 'COMFORT'), on = (Number(v.rpm) || 0) > 300, pwr = car.pwr || 'on';
    ctlCard.querySelectorAll('.ck-g').forEach((g) => g.classList.toggle('on', g.dataset.g === st || (g.dataset.g === 'S' && (st === 'S' || st === 'M')) || (/[-+]/.test(g.dataset.g) && st === 'M')));
    ctlCard.querySelector('.ck-pbtn').classList.toggle('on', st === 'P');
    ctlCard.querySelectorAll('.ck-mode').forEach((m) => m.classList.toggle('on', m.dataset.btn === mode || (m.dataset.btn === 'SPORT' && mode === 'SPORT+')));
    ctlCard.querySelector('.ck-start').classList.toggle('on', pwr === 'on' || pwr === 'starting' || pwr === 'ignition');
    ctlCard.querySelector('.ck-epb').classList.toggle('on', !!((car.extra && car.extra.tt) || {}).park);
    const tt = (car.extra && car.extra.tt) || {};
    ctlCard.querySelector('.ck-hold').classList.toggle('on', !!tt.autoH);
    ctlCard.querySelector('[data-btn="dsc"]').classList.toggle('on', !!tt.dscOff);
    gearOut.textContent = '기어 ' + (/^[DSM]$/.test(st) ? st + (v.gear || '') : st) + ' · ' + (mode === 'SPORT+' ? 'SPORT+' : mode) + ({ ignition: ' · 점화만', starting: ' · 시동 거는 중', ending: ' · 시동 끄는 중', living: ' · 시동 꺼짐', parked: ' · 차량 슬립' }[pwr] || (on ? '' : car.kind === 'phev' ? ' · 엔진 정지 (전기)' : ' · 엔진 정지'));
  }

  /* ---------------- what the controller did (from here, the keys or the mouse wheel over the screen) ---------------- */
  const DIR_KO = { N: '위', S: '아래', E: '오른쪽', W: '왼쪽' };
  function say(s) { ctlOut.textContent = s; }
  function turn(n) {
    K.angle += n * 15;                          // (a detent: 24 a turn)
    knobRot.style.transform = `rotate(${K.angle}deg)`;
    ctlCard.classList.remove('cw', 'ccw'); void ctlCard.offsetWidth; ctlCard.classList.add(n > 0 ? 'cw' : 'ccw');
    clearTimeout(K.turnT); K.turnT = setTimeout(() => ctlCard.classList.remove('cw', 'ccw'), 350);
    say(n > 0 ? '돌림 ▶ 시계 방향 (+' + n + ')' : '돌림 ◀ 반시계 방향 (' + n + ')');
  }
  function press(on) { K.press = on; knob.classList.toggle('pressed', on); if (on) say('누름'); }
  function tilt(d) {
    K.tilt = d;
    const o = { N: [0, -10], S: [0, 10], E: [10, 0], W: [-10, 0] }[d] || [0, 0];
    knob.style.transform = `translate(${o[0]}px, ${o[1]}px)`;
    ctlCard.querySelectorAll('.ck-arrows path').forEach((a) => a.classList.toggle('on', a.dataset.dir === d));
    if (d) say('밀기: ' + DIR_KO[d]);
  }
  function btn(name, text) {
    const b = ctlCard.querySelector('[data-btn="' + name + '"]');
    if (b) { b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 220); }
    say(text || name.toUpperCase());
  }
  say('휠·키·마우스로 조작');

  /* ---------------- using them ---------------- */
  const svgOf = (card) => card.querySelector('svg');
  /** a pointer's place in an svg's own units */
  const local = (svg, e) => { const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; return p.matrixTransform(svg.getScreenCTM().inverse()); };
  function drag(target, on) {
    target.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const move = on(e);
      if (!move) return;
      e.preventDefault();
      try { target.setPointerCapture(e.pointerId); } catch (x) { /* gone */ }
      const mv = (ev) => { if (ev.pointerId === e.pointerId) move.move(ev); };
      const end = (ev) => { if (ev.pointerId !== e.pointerId) return; target.removeEventListener('pointermove', mv); target.removeEventListener('pointerup', end); target.removeEventListener('pointercancel', end); move.end(ev); };
      target.addEventListener('pointermove', mv); target.addEventListener('pointerup', end); target.addEventListener('pointercancel', end);
    });
  }
  // the wheel: turned by its rim; a double click: straight ahead
  {
    const svg = svgOf(wheelCard);
    let last = 0;
    const set = (deg) => { K.hand.steer = clamp(Math.round(deg), -450, 450); veh(); const t = performance.now(); if (t - last > 40) { last = t; manualSet({ steer: K.hand.steer }); } };
    drag(svg, (e) => {
      if (e.target.closest && e.target.closest('.ck-cruise-key, .ck-stalk-key')) return null;
      const a0 = Math.atan2(local(svg, e).y, local(svg, e).x), s0 = Number(car.v.steer) || 0;
      let prev = a0, acc = 0;
      return {
        move: (ev) => { const p = local(svg, ev), a = Math.atan2(p.y, p.x); let d = a - prev; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; prev = a; acc += d; set(s0 + acc * 180 / Math.PI); },
        end: () => { if (K.hand.steer !== null) manualSet({ steer: K.hand.steer }); K.hand.steer = null; },
      };
    });
    svg.addEventListener('dblclick', (e) => { if (e.target.closest && e.target.closest('.ck-cruise-key, .ck-stalk-key')) return; manualSet({ steer: 0 }); veh(); });
    // All controls are the photo's live left-spoke hit regions; they move with the wheel.
    const put = (k, v) => send({ t: 'extra', k, v });
    const cruise = (val, steer) => {
      put('assist', val);
      if (steer !== undefined) send({ t: 'adas', op: 'stw', v: steer ? 'green' : 'off' });
    };
    const keyAction = (key, shifted) => {
      const name = key.dataset.cruise, x = car.extra || {}, now = accCurrent();
      const steerOn = ((x.adas && x.adas.stw) || 'off') !== 'off';
      if (name === 'assist') cruise(now || steerOn ? 0 : setSpeed(Number(car.v.speed) || 60), !(now || steerOn));
      else if (name === 'resume') cruise(now || steerOn ? 0 : resumeSpeed(), now || steerOn ? false : undefined);
      else if (name === 'set') cruise(setSpeed(Number(car.v.speed) || 60));
      else if (name === 'plus' || name === 'minus') {
        const sign = name === 'plus' ? 1 : -1;
        if (accSupported()) {
          const value = setSpeed((now || resumeSpeed()) + sign * (shifted ? 10 : 1));
          put(now ? 'assist' : 'assistResume', value);
        } else if (now) {
          const list = [60, 90, 120];
          put('assist', list[clamp(list.indexOf(nearestLegacy(now)) + sign, 0, 2)]);
        }
      } else if (name === 'gap' && accSupported()) {
        const level = ((x.assistGap - 1 + (shifted ? 3 : 1)) % 4) + 1;
        put('assistGap', level);
      } else if (name === 'heat') put('wheelHeat', !x.wheelHeat);
      else return;
      key.classList.add('hit'); setTimeout(() => key.classList.remove('hit'), 220);
    };
    // (1.34.0) RES / CANCEL held: the body controller reports Cancel down while it is (Engine Config's steering wheel
    // shortcut holds it 1.5 - 4 s); a hold of more than 0.6 s is only that, not a press (no resume, no cancel)
    {
      const res = wheelCard.querySelector('[data-cruise="resume"]');
      let downAt = 0, held = false;
      const up = () => { if (downAt) { send({ t: 'key', k: 'cancel', down: false }); held = Date.now() - downAt > 600; downAt = 0; } };
      res.addEventListener('pointerdown', (e) => { downAt = Date.now(); held = false; res.setPointerCapture(e.pointerId); send({ t: 'key', k: 'cancel', down: true }); });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => res.addEventListener(ev, up));
      res.addEventListener('click', (e) => { if (held) { held = false; e.stopImmediatePropagation(); } }, true);
    }
    cruiseKeys.forEach(key => {
      key.addEventListener('click', e => keyAction(key, e.shiftKey));
      key.addEventListener('keydown', e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault(); e.stopPropagation(); if (!e.repeat) keyAction(key, e.shiftKey);
      });
    });
    // (1.38.0) one physical column lever: its upper part right, its lower part left, its middle off. The two printed arrow marks are not independent buttons.
    const indicate = dir => put('indicator', (car.extra || {}).indicator === dir ? 'off' : dir);
    let turnGesture = null;
    const clearTurn = () => {
      turnGesture = null; turnStalk.classList.remove('held');
      const ind = (car.extra || {}).indicator; leverAt(ind === 'right', ind === 'left');
    };
    turnStalk.addEventListener('pointerdown', e => {
      if (e.button !== 0 || turnGesture) return;
      e.preventDefault(); e.stopPropagation();
      const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
      const at = p.matrixTransform(turnStalk.getScreenCTM().inverse());
      const tap = at.y < -36 ? 'right' : at.y > -32 ? 'left' : 'off';
      turnGesture = { id: e.pointerId, y: local(svg, e).y, tap };
      try { turnStalk.setPointerCapture(e.pointerId); } catch (_) { /* pointer unavailable */ }
    });
    turnStalk.addEventListener('pointermove', e => {
      if (!turnGesture || turnGesture.id !== e.pointerId) return;
      const dy = local(svg, e).y - turnGesture.y;
      if (Math.abs(dy) >= 4) turnStalk.classList.add('held');
      if (turnStalk.classList.contains('held')) leverAt(dy <= -4, dy >= 4);
    });
    turnStalk.addEventListener('pointerup', e => {
      if (!turnGesture || turnGesture.id !== e.pointerId) return;
      e.stopPropagation();
      const dy = local(svg, e).y - turnGesture.y;
      const tap = turnGesture.tap;
      clearTurn();
      if (Math.abs(dy) >= 4) indicate(dy < 0 ? 'right' : 'left');
      else if (tap === 'off') put('indicator', 'off');
      else indicate(tap);
    });
    ['pointercancel', 'lostpointercapture'].forEach(type => turnStalk.addEventListener(type, e => {
      if (turnGesture?.id === e.pointerId) clearTurn();
    }));
    turnStalk.addEventListener('keydown', e => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'Escape'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      if (e.key === 'ArrowUp') indicate('right');
      else if (e.key === 'ArrowDown') indicate('left');
      else put('indicator', 'off');
    });
  }
  // the pedals: pressed while held (down: further); let go, they come back
  {
    const svg = svgOf(pedalCard);
    const pedal = (which) => drag(svg.querySelector(which === 'accel' ? '.ck-accel' : '.ck-brake'), (e) => {
      const y0 = local(svg, e).y;
      const put = (y) => {
        const f = clamp(0.25 + (y - y0) / 70, 0, 1);
        if (which === 'accel') { K.hand.pedal = Math.round(f * 100); manualSet({ pedal: K.hand.pedal, throttle: K.hand.pedal }); } else { K.hand.brake = f; manualSet({ pedal: 0, throttle: 0, gLong: -Math.round(f * 90) / 100 }); }
        veh();
      };
      put(y0);
      return {
        move: (ev) => put(local(svg, ev).y),
        end: () => { if (which === 'accel') { K.hand.pedal = null; manualSet({ pedal: 0, throttle: 0 }); } else { K.hand.brake = null; manualSet({ gLong: 0 }); } veh(); },
      };
    });
    pedal('accel'); pedal('brake');
  }
  // the controller: the mouse wheel over it turns it; the ring dragged round turns it; the middle pressed presses it,
  // pushed off the middle (a drag past its edge) pushes it that way; the arrows on it push it too
  {
    const svg = ctlCard.querySelector('.g20-console-inner');
    let acc = 0;
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      acc += e.deltaMode === 1 ? e.deltaY / 3 : e.deltaMode === 2 ? e.deltaY * 3 : e.deltaY / 60;
      const n = Math.trunc(acc);
      if (n) { acc -= n; ctl.turn(n); }
    }, { passive: false });
    const atKnob = (e) => { const p = local(svg, e); return { x: (p.x - KX) / KNOB_SX, y: (p.y - KY) / KNOB_SY }; };
    drag(knob, (e) => {
      const p0 = atKnob(e), r = Math.hypot(p0.x, p0.y);
      if (r > 74) return null;
      const arrow = e.target.closest && e.target.closest('[data-dir]');
      if (arrow) { ctl.tilt(arrow.dataset.dir); return { move: () => {}, end: () => ctl.tilt(null) }; }
      if (r > 57) {                                // the ring: turned, a detent every 15 degrees
        let prev = Math.atan2(p0.y, p0.x), acc2 = 0;
        return {
          move: (ev) => { const p = atKnob(ev), a = Math.atan2(p.y, p.x); let d = a - prev; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; prev = a; acc2 += d * 180 / Math.PI; while (Math.abs(acc2) >= 15) { const sg = Math.sign(acc2); acc2 -= sg * 15; ctl.turn(sg); } },
          end: () => {},
        };
      }
      // (held still a moment: pressed; moved off the middle first: pushed that way; a quick click: a press)
      let dir = null, pressed = false;
      const t = setTimeout(() => { if (!dir) { pressed = true; ctl.press(true); } }, 140);
      return {
        move: (ev) => {
          if (pressed) return;
          const p = atKnob(ev), dx = p.x - p0.x, dy = p.y - p0.y;
          const want = Math.hypot(dx, dy) < 16 ? null : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'E' : 'W') : (dy > 0 ? 'S' : 'N');
          if (want === dir) return;
          clearTimeout(t);
          if (dir) ctl.tilt(null);
          dir = want;
          if (dir) ctl.tilt(dir);
        },
        end: () => { clearTimeout(t); if (pressed) ctl.press(false); else if (dir) ctl.tilt(null); else { ctl.press(true); setTimeout(() => ctl.press(false), 90); } },
      };
    });
    // the buttons: HOME and BACK the controller's; the drive modes (SPORT again: SPORT+); START/STOP the engine;
    // AUTO H a light only; the rest are there to look at
    const TIP = { home: 'HOME: 홈 (앱 목록), H 키', back: 'BACK: 뒤로, Backspace 키', start: 'START/STOP: 시동 켜기 · 끄기 (끄고 30초 뒤 차량 슬립)', SPORT: 'SPORT (한 번 더: SPORT+)', COMFORT: 'COMFORT', 'ECO PRO': 'ECO PRO',
      autoh: 'AUTO H: 계기판에 표시', dsc: 'DSC OFF: 계기판에 표시', epb: '주차 브레이크: 누르면 걸림, 다시 누르면 풀림 (계기판에 표시)' };
    ctlCard.querySelectorAll('.ck-btn').forEach((b) => {
      const name = b.dataset.btn;
      b.append(Object.assign(document.createElementNS(NS, 'title'), { textContent: TIP[name] || name.toUpperCase() + ': 데모에는 없는 버튼' }));
      b.addEventListener('click', () => {
        if (name === 'home') ctl.home();
        else if (name === 'back') ctl.back();
        else if (name === 'SPORT' || name === 'COMFORT' || name === 'ECO PRO') { const m = name === 'SPORT' && car.v.driveMode === 'SPORT' ? 'SPORT+' : name; manualSet({ driveMode: m }, true); btn(name, m); }
        else if (name === 'start') { const was = car.pwr === 'on' || car.pwr === 'starting'; engine(); btn(name, was ? '시동 끔' : '시동 켬'); }
        else if (name === 'autoh' || name === 'dsc' || name === 'epb') {
          // (AUTO H, DSC OFF, the parking brake: their lights on the cluster; pressed again, off)
          const k = { autoh: 'autoH', dsc: 'dscOff', epb: 'park' }[name], was = !!((car.extra && car.extra.tt) || {})[k];
          send({ t: 'tt', k, v: !was });
          btn(name, name === 'epb' ? (was ? '주차 브레이크 풀림' : '주차 브레이크 걸림') : (name === 'autoh' ? 'AUTO H ' : 'DSC OFF ') + (was ? '끔' : '켬'));
        }
        else btn(name);
      });
    });
    // the lever: pushed forward or pulled back and let go (R, N, D, as the car's: once a step), to the left for S and
    // there forward / back for M − / +, to the right from S back to D; P on its top; the marks too
    const gearTo = (stage, gear) => manualSet({ stage, gear: /^[DSM]$/.test(stage) ? Math.max(1, Math.min(8, gear || Number(car.v.gear) || 1)) : 0 });
    function shift(d) {
      const st = String(car.v.stage || 'P'), g = Number(car.v.gear) || 1;
      if (st === 'S' || st === 'M') {
        if (d === 'N') gearTo('M', g - 1); else if (d === 'S') gearTo('M', g + 1); else if (d === 'E') gearTo('D');
      } else if (d === 'N') gearTo(st === 'D' ? 'N' : 'R');
      else if (d === 'S') gearTo(st === 'R' ? 'N' : 'D');
      else if (d === 'W' && st === 'D') gearTo('S');
      say({ N: '레버 앞으로', S: '레버 뒤로', W: '레버 왼쪽', E: '레버 오른쪽' }[d]);
    }
    drag(lever, (e) => {
      if (e.target.closest && e.target.closest('.ck-g')) return null;
      const p0 = local(svg, e), onP = e.target.closest && e.target.closest('.ck-pbtn');
      let dir = null;
      return {
        move: (ev) => {
          const p = local(svg, ev), dx = p.x - p0.x, dy = p.y - p0.y;
          dir = Math.hypot(dx, dy) < 12 ? null : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'E' : 'W') : (dy > 0 ? 'S' : 'N');
          const o = { N: [0, -16], S: [0, 16], E: [12, 0], W: [-14, 0] }[dir] || [0, 0];
          lever.style.transform = `translate(${o[0]}px, ${o[1]}px)`;
        },
        end: () => { lever.style.transform = ''; if (dir) shift(dir); else if (onP) { gearTo('P'); say('P'); } },
      };
    });
    ctlCard.querySelectorAll('.ck-g').forEach((g) => g.addEventListener('click', () => {
      const k = g.dataset.g, gr = Number(car.v.gear) || 1;
      if (k === '-' || k === '+') gearTo('M', gr + (k === '+' ? 1 : -1)); else gearTo(k);
    }));
  }
  /** START/STOP: on, the car is switched off (standing, in P, asleep after a while); off or asleep, it starts (demo/server.js) */
  function engine() {
    send({ t: 'pwr', s: car.pwr === 'on' || car.pwr === 'starting' ? 'off' : 'on' });
  }
  return { veh, turn, press, tilt, btn };
}
