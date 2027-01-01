'use strict';
/**
 * demo/preload.js - loaded first in every app process of the MGU demo (node -r, demo/server.js). The app itself runs
 * unchanged with its own kit (kit/tools/hu-stub.js); this file only stands in for what a PC does not have:
 *
 *   car       kit/sim.js (the demo drive car.js and Live Data use) gives the demo panel's values instead of its own
 *             drive: one car for every app and the cluster (IPC {t:'veh', v} from the server, 20 a second)
 *   readings  the cluster apps' data.js (shared/data.js): the panel's boost, intake air, gearbox oil, drive mode ...
 *             over its own demo values
 *   cluster   cluster_render_client.js: the real client, but with no socket - what the app makes (layers, uniforms,
 *             binds, pixels) is kept as the client keeps it and sent to the server (IPC {t:'cluster'}), which the page
 *             draws with WebGL as the KOMBI would
 *   files     /dev/shm/... and /run/... (the apps' shared files: Car profile, Cluster Info's providers, the Waze map's
 *             status) go to the demo's own folder (DEMO_SHM), so they work on Windows too
 *   Windows   the renderer's socket is a named pipe there: kit/renderd.js takes it (fs.statSync says "socket")
 *
 * Nothing here is app-specific: an app changed in apps/ runs here as changed.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const SHM = process.env.DEMO_SHM || '';
const APP_ID = process.env.DEMO_APP || '';
/* ---------------- (1.45.0) the drive log's clock ----------------
   AK Cluster ADAS softens what it draws by the clock (Date.now): its road, its cars, its signs' ten seconds. So that a drive
   replayed twice as fast is drawn as it was, and a paused one stays, its clock goes as fast as the replay does (the server's
   VEH.rpClock: 0 paused, 1, 2, 4). Only in that app's process; what it shares with the others by the time of day (files:
   REAL_CLOCK), and this file (RT), keep the real one. It never goes back. */
const RT = Date.now.bind(Date);
let clockBy = 1, clockFrom = 0, clockAt = 0;
function clockRate(x) { if (x === clockBy || APP_ID !== 'akakingj_cluster_adas') return; const r = RT(); clockAt = clockAt + (r - clockFrom) * clockBy; clockFrom = r; clockBy = x; }
if (APP_ID === 'akakingj_cluster_adas') {
    clockFrom = clockAt = RT();
    Date.now = () => Math.floor(clockAt + (RT() - clockFrom) * clockBy);
    global.__demoRealDate = class extends Date { static now() { return RT(); } };
    const REAL_CLOCK = /[\\/](presence|hud_here|providers|guide_page|go_page|last_on|cluster_turn|logs)\.js$/, compile = Module.prototype._compile;
    Module.prototype._compile = function (code, file) { return compile.call(this, REAL_CLOCK.test(file) ? "'use strict';const Date=global.__demoRealDate;" + code : code, file); };
}
const send = (m) => { if (process.send && process.connected) { try { process.send(m); } catch (e) { /* the server is gone */ } } };

/* ---------------- files: /dev/shm and /run into the demo's folder ---------------- */
if (SHM) {
    const map = (p) => {
        if (typeof p !== 'string') return p;
        const q = p.replace(/\\/g, '/');
        if (q.startsWith('/dev/shm/') || q === '/dev/shm') return path.join(SHM, q.slice('/dev/shm'.length));
        if (q.startsWith('/run/')) return path.join(SHM, 'run', q.slice(5));
        return p;
    };
    const one = ['readFile', 'readFileSync', 'writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'existsSync', 'stat', 'statSync',
        'lstat', 'lstatSync', 'mkdir', 'mkdirSync', 'readdir', 'readdirSync', 'unlink', 'unlinkSync', 'open', 'openSync', 'access', 'accessSync',
        'utimes', 'utimesSync', 'watch', 'watchFile', 'unwatchFile', 'createReadStream', 'createWriteStream', 'rmSync', 'rm', 'chmod', 'chmodSync', 'truncate', 'truncateSync'];
    const two = ['rename', 'renameSync', 'copyFile', 'copyFileSync'];
    one.forEach((k) => { const f = fs[k]; if (typeof f === 'function') fs[k] = function (p, ...a) { return f.call(this, map(p), ...a); }; });
    two.forEach((k) => { const f = fs[k]; if (typeof f === 'function') fs[k] = function (p, q, ...a) { return f.call(this, map(p), map(q), ...a); }; });
    if (fs.promises) ['readFile', 'writeFile', 'stat', 'mkdir', 'readdir', 'unlink', 'access'].forEach((k) => { const f = fs.promises[k]; if (typeof f === 'function') fs.promises[k] = function (p, ...a) { return f.call(this, map(p), ...a); }; });
    // (a folder an app writes into without making it first)
    ['cluster-info', 'cluster-layouts', 'mgu-hud', 'run'].forEach((d) => { try { fs.mkdirSync(path.join(SHM, d), { recursive: true }); } catch (e) { /* there */ } });
}

/* ---------------- Windows: the renderer's named pipe counts as a socket ---------------- */
if (process.platform === 'win32') {
    const st = fs.statSync;
    fs.statSync = function (p, ...a) {
        if (typeof p === 'string' && /^\\\\[.?]\\pipe\\/.test(p)) return { isSocket: () => true, isFile: () => false, isDirectory: () => false, size: 0, mtimeMs: 0 };
        return st.call(this, p, ...a);
    };
}

/* ---------------- the car: the panel's values ---------------- */
// (kit/tools/hu-stub.js feeds the car's main signals itself, from the server's {t:'sig'}; the ones it has no feed for
// go here through its signals stub: hu.feed, the head unit object it makes - found as the EventEmitter that has it)
let VEH = null, vehAt = 0, lightKey = '', lightAt = 0, stalkSent = -1, stalkAt = 0;
const emitters = [];
// the turn signal lever / the function blinking (indicators.js in Cluster Info, hud-signals.js in Redline)
const IND = { off: ['BLINKEN_AUS', 'BLINKEN_AUS'], left: ['DAUER_BLINKEN_LINKS_EIN', 'DAUERBLINKEN_LINKS'],
    right: ['DAUER_BLINKEN_RECHTS_EIN', 'DAUERBLINKEN_RECHTS'], both: ['BEIDSEITIGES_BLINKEN_EIN', 'WARNBLINKEN_MANUELL'] };
const huFeed = () => { const h = emitters.find((e) => typeof e.feed === 'function'); return h ? h.feed : null; };
process.on('message', (m) => {
    if (m && (m.t === 'roadSign' || m.t === 'pos' || m.t === 'guide')) { roadMsg(m); return; }
    if (!m || m.t !== 'veh') return;
    VEH = m.v; vehAt = RT();
    clockRate(typeof VEH.rpClock === 'number' ? VEH.rpClock : 1);
    const feed = huFeed();
    if (!feed) return;
    try {
        // (1.34.0) the left stalk's switches (Light IndicatorSteeringColumn / Complete, operationColumnStalks): bit 64 while
        // BC is held (Engine Config's bc_hold.js), at once when it changes and every second
        const stalk = VEH.keys && VEH.keys.bc ? 64 : 0;
        if (stalk !== stalkSent || RT() - stalkAt > 1000) {
            stalkSent = stalk; stalkAt = RT();
            feed('de.bmw.body.Light', 'IndicatorSteeringColumn', { operationColumnStalks: stalk });
            feed('de.bmw.body.Light', 'IndicatorSteeringColumnComplete', { operationColumnStalks: stalk });
        }
        // the sport display's boost (FES): hundredths of a bar over atmosphere (Cluster Info's BOOST, Redline's)
        if (typeof VEH.boostActual === 'number') feed('de.bmw.infotainment.drivingexcitement.FES', 'statusSwitchDriveDynamicSport2', { displayBoostPressure: Math.max(0, Math.min(253, Math.round(VEH.boostActual * 100))) });
        // the turn signals (Light.StatusFunctionsIndicators / 2: Cluster Info's and Redline's HUD arrows, Ambient config) and
        // day / night (the light sensor): as the car hands them over, by name; when they change, and every second
        const key = VEH.indicator + '|' + VEH.night, now = RT();
        if (key !== lightKey || now - lightAt > 1000) {
            lightKey = key; lightAt = now;
            const L = IND[VEH.indicator] || IND.off;
            const v = { controlIndicateDirection: L[0], activeFunctionIndicateDirection: L[1] };
            feed('de.bmw.body.Light', 'StatusFunctionsIndicators', v);
            feed('de.bmw.body.Light', 'StatusFunctionsIndicators2', v);
            feed('de.bmw.infotainment.vehicle.Vehicle', 'statusDayNightChangeOver', { dayNightChangeOver: VEH.night ? 'NACHT' : 'TAG' });
        }
        // the selected gear (AK Cluster Plus's gear): when it changes, as the car sends it, and every second
        const sel = selectOf(VEH);
        if (sel && (sel !== selSent || now - selAt > 1000)) {
            selSent = sel; selAt = now;
            feed('de.bmw.infrastructure.VehicleInformation', 'DataPowerTrain2', { statusGearSelectionDrive: sel });
        }
    } catch (e) { /* an app without it */ }
    // (1.41.0) the car's state goes at once when it changes
    if (VEH.pwr !== pwrSent) { pwrSent = VEH.pwr; slowAt = 0; }
    try { if (RT() - slowAt >= 1000) { slowAt = RT(); slowSignals(feed, VEH); } } catch (e) { /* an app without them */ }
    try { songSignals(feed, VEH.song); } catch (e) { /* an app without it */ }
    if (VEH.rp) { try { logRoad(VEH.rp); } catch (e) { /* another version of the app */ } }
    try { parkSignals(feed, VEH.park); } catch (e) { /* an app without them */ }
    try { adasSignals(feed, VEH.adas); } catch (e) { /* an app without them */ }
});
/* ---------------- (1.31.0) the turn signal lamp, flash by flash ----------------
   As the car's CDS2 statusIndicate: the lamp lit 335 ms, dark 303 (the cluster arrow's beat measured on the owner's car,
   Redline's hud-signals.js / AK HUD Info's indicators.js), from the moment the stalk went (the server's indAt), so the
   apps' arrows follow the lamp as on the car, and the page's arrows (web/lights.js) blink on the same beat. */
const LAMP_ON = 335, LAMP_PERIOD = 638;
const LAMP = { left: 'BLINKER_LINKS_EIN', right: 'BLINKER_RECHTS_EIN', both: 'BEIDE_BLINKER_EIN' };
let lampSent = null, lampAt = 0;
setInterval(() => {
    const feed = VEH && fresh() ? huFeed() : null;
    if (!feed) return;
    const ind = LAMP[VEH.indicator], now = RT();
    const lit = !!ind && ((now - (VEH.indAt || 0)) % LAMP_PERIOD + LAMP_PERIOD) % LAMP_PERIOD < LAMP_ON;
    const v = lit ? ind : 'BLINKER_AUS';
    if (v === lampSent && now - lampAt < 1000) return;
    lampSent = v; lampAt = now;
    try { feed('de.bmw.infotainment.vehicle.CDS2', 'statusIndicate', { statusIndicateDirection: v }); } catch (e) { /* an app without it */ }
}, 15).unref();
/* ---------------- (1.16.0) the front camera: the road users, the light ahead, the car ahead (demo/adas.js's world) ----------------
   As AK Cluster' adas_feed.js reads them (the owner's drives of Nov 29 2026): ObjectRecognition's
   objectRecognitionInfo[] and ObjectPosition's objectPositionInfo[] in the same order (paired by place), positionX m
   ahead, positionY m to the LEFT; the light's colour 0 red, 2 green, 3 yellow (ID 63 colour 15: none), trafficLightArrow 1
   the left-turn arrow lit (1.20.0, as drives on the car showed: with red or green); the car ahead
   by its object ID (255: none). Each veh message: about 20 a second, as the car's 18. */
const OBJ_IF = 'de.bmw.environmentalmodel.ObjectRecognitionFrontCamera2', TL_IF = 'de.bmw.environmentalmodel.TrafficLightRecognitionFrontCameraLegacy', GAP_IF = 'de.bmw.dass.GapVehicleAhead';
// (1.39.0) the car's gong player: AK HUD Info's departure alerts ask it for a sound (requestGong); the page plays a beep (web/demo.js)
const GONG_IF = 'de.bmw.infotainment.gp.gongplayer.IGPCommand';
/* (1.20.0) the camera's lanes, as AK Cluster' adas_lanes.js reads them (its test's fields, the drives of Nov 29
   2026): laneRecognitionFront.widthEgoLane (m); laneBoundaryFront[] { existenceProbability, pointSegment1.y (m, + left),
   horizontalCurvatureSegment1 (1/m, + left), curvatureChangeSegment1, headingAngleSegment1, viewRange };
   laneBoundaryPropertiesFront[].typeInfo.type (DASHED, SOLID) in the same order; about 16 - 18 a second (here each veh
   message's 20). LaneChange { laneChange: 1 left, 2 right } once as our car crosses. */
const LANE_IF = 'de.bmw.environmentalmodel.LaneBoundaries';
let laneN = null;
function laneSignals(feed, L) {
    if (!L) { laneN = null; return; }
    fire(LANE_IF, 'LaneBoundaries', {
        laneRecognitionFront: { widthEgoLane: L.width },
        laneBoundaryFront: L.log ? L.bounds.map((y) => ({ statusMeasurement: 'ELEMENT_MEASURED', existenceProbability: 1, pointSegment1: { x: 0, y }, baseSegment1: { angle: L.head, curvature: L.c }, parametersSegment1: { curvatureChange: L.dc, validLength: L.range } }))      // (1.44.0) a drive log's: in the car's own form
            : L.bounds.map((y) => ({ existenceProbability: 0.95, pointSegment1: { y }, horizontalCurvatureSegment1: L.c, curvatureChangeSegment1: 0, headingAngleSegment1: 0, viewRange: 80 })),
        laneBoundaryPropertiesFront: L.kinds.map((type, i) => ({ typeInfo: { type }, color: L.yellow && L.yellow[i] ? 2 : 1 })),      // (1.43.0: yellow 2, the centre line)
    }, feed);
    if (laneN !== null && L.n > laneN && L.dir) fire(LANE_IF, 'LaneChange', { laneChange: L.dir === 'left' ? 1 : 2 }, feed);
    laneN = L.n;
}
const CLASS = { pedestrian: 'PEDESTRIAN', cyclist: 'CYCLIST', bike: 'BIKE_MOTORBIKE_MOPED', sedan: 'CAR_WITH_OR_WITHOUT_TRAILER', truck: 'TRUCK_BUS_VAN' };
const MOVE = { same: 'MOVING_OBJECT_MOVEMENT_DIRECTION_SAME_AS_EGOVEHICLE', oncoming: 'MOVING_OBJECT_MOVEMENT_DIRECTION_ONCOMMING',
    stopped: 'STOPPED_OBJECT_MOVEMENT_DIRECTION_WAS_SAME_AS_EGOVEHICLE', parked: 'STATIONARY_OR_PARKING_OBJECT_UNKNOWN' };
const TUBE = { ego: 'OBJECT_IN_EGO_LANE', left: 'OBJECT_IN_NEXT_LANE_LEFT', right: 'OBJECT_IN_NEXT_LANE_RIGHT', left2: 'OBJECT_IN_NEXT_BUT_ONE_LANE_LEFT', right2: 'OBJECT_IN_NEXT_BUT_ONE_LANE_RIGHT' };
const CUT = { in_left: 'CUTTING_IN_FROM_LEFT', in_right: 'CUTTING_IN_FROM_RIGHT', out_left: 'CUTTING_OUT_TO_THE_LEFT', out_right: 'CUTTING_OUT_TO_THE_RIGHT' };
const COLOUR = { red: 0, green: 2, yellow: 3 };
let adasWas = false;
/* (1.43.0) the park distance sensors, in reverse (demo/server.js parkStep): 8 at each end, the left half's from its corner to
   the middle, then the right half's; cm, 253 nothing in range. Ten times a second as the car's; out of reverse once 255 */
const PDC_IF = 'de.bmw.dass.ParkDistanceInformation';
let pdcAt = 0, pdcWas = false;
function parkSignals(feed, p) {
    if (!p && !pdcWas) return;
    if (p && RT() - pdcAt < 100) return;
    pdcAt = RT(); pdcWas = !!p;
    const none = [255, 255, 255, 255, 255, 255, 255, 255];
    fire(PDC_IF, 'RearDistanceNotificationPDC2', p ? p.rear : none, feed);
    fire(PDC_IF, 'FrontDistanceNotificationPDC2', p ? p.front : none, feed);
}
/* (1.44.0) the drive log's player: the road as it was drawn on the car (its bend, the log's), where AK Cluster ADAS would put it
   on the cluster now - the two lines of our lane, by the app's own view, looked at only - and how far aside each is 35 m on */
let overAt = 0;
function logRoad(b) {
    if (!b || RT() - overAt < 100) return;
    overAt = RT();
    const k = Object.keys(require.cache).find((f) => /akakingj_cluster_adas[\\/].*layout_adas\.js$/.test(f)), m = k && require.cache[k].exports;
    const s = m && typeof m.lastScene === 'function' ? m.lastScene() : null;
    if (!s || !s.V || !s.st || !s.shape || typeof s.V.at !== 'function' || Date.now() - s.at > 1000) return;
    const road = (c, dc, r) => (x) => { if (!(x > 0)) return 0; const q = Math.min(x, Math.max(1, r)); return q * q * (c / 2 + q * dc / 6) + (x - q) * (c * q + dc * q * q / 2); };
    const own = s.V.bend, was = road(b.c, b.dc, b.r), lines = [1.75, -1.75].map(() => []);
    try { s.V.bend = was; [1.75, -1.75].forEach((y, i) => { for (let x = 1; x <= 70; x += x < 12 ? 1 : 3) { const p = s.V.at(x, y, 0, s.st.camY); if (p.d > 1 && p.y > 0 && p.y < 646 && p.x > -200 && p.x < 2120) lines[i].push([Math.round(p.x), Math.round(p.y)]); } }); } finally { s.V.bend = own; }
    // (1.45.0: 10, 35 and 50 m on, and of which moment of the log)
    const far = (f) => [10, 35, 50].map((x) => Math.round(f(x) * 100) / 100);
    send({ t: 'rpOver', lines, at: b.t, warm: b.warm, was: far(was), now: far((x) => (s.shape.at ? s.shape.at(x) : 0)) });
}
function adasSignals(feed, w) {
    try { laneSignals(feed, w && w.lanes); } catch (e) { /* an app without them */ }
    const on = !!(w && Array.isArray(w.objs) && (w.objs.length || w.light !== 'none'));
    if (!on && !adasWas) return;
    adasWas = on;
    // (the camera sees ahead: from our car's front, 240 m at most)
    const seen = on ? w.objs.filter((o) => o.z > 0 && o.z < 240) : [];
    fire(OBJ_IF, 'ObjectRecognition', { numberOfObjects: seen.length, objectRecognitionInfo: seen.map((o) => ({ objectID: o.id, classificationType: CLASS[o.type] || 'UNKNOWN',
        statusMovement: MOVE[o.move] || MOVE.same, drivingTubeMapping: TUBE[o.tube] || 'OBJECT_NOT_IN_A_LANE', modeLateral: CUT[o.cut] || 'NO_LATERAL_MOVEMENT' })) });
    fire(OBJ_IF, 'ObjectPosition', { objectPositionInfo: seen.map((o) => ({ positionX: Math.round(o.z * 100) / 100, positionY: typeof o.y === 'number' ? o.y : Math.round(-o.lat * 100) / 100, objectPositionInfoInvalidFlags: 254 })) });
    const c = on ? COLOUR[w.light] : undefined;
    // ((1.17.0) the public list's light drive: a light with no distance of its own, x 255 - AK HUD Info takes the list's)
    fire(TL_IF, 'RecognitionTrafficLightCamera', c === undefined ? { trafficLightID: 63, trafficLightColor: 15, trafficLightArrow: 0, trafficLightStatus: 0 }
        : { trafficLightID: w.lightId || 4, trafficLightColor: c, trafficLightArrow: w.arrow ? 1 : 0, trafficLightStatus: 0, trafficLightPositionX: w.lightNoX ? 255 : typeof w.lightX === 'number' ? w.lightX : 60, trafficLightPositionY: 150, trafficLightPositionZ: 45, qualityRecognitionTrafficLight: 6 });
    // (1.39.0) with its gap, as the radar's: 0.0625 m steps, 2 m less than the camera's place of it (the apps' lead.js, adas_gap.js)
    const lead = on && w.lead ? w.objs.find((o) => o.id === w.lead) : null;
    feed(GAP_IF, 'DataFrontVehicle', { qualifierEventDataFunctionFrontVehicle: 1, frontVehicleObjectID: lead ? lead.id : 255, frontVehicleGapX: lead ? Math.max(1, Math.round((lead.z - 2) / 0.0625)) : 0 });
}

/* ---------------- (1.16.0) the events the apps subscribe to (ctx.signals.on): the stub has fields only ----------------
   kit/tools/hu-stub.js's signals stub hands an app no proxy and no events; for the front camera's and the speed limit
   sign's services an app gets a stand-in proxy here, and fire() calls the handlers of its events (and the stub's field
   handlers of the same name: an app that takes the event as a field). Only the modules wrapped below see it. */
const CAM_IF = 'de.bmw.environmentalmodel.SignRecognitionFrontCamera', CAM_EV = 'TrafficSignRecognitionFrontCamera';
const POS_IF = 'de.bmw.infotainment.navigation.positioning.Positioning';
const GUIDE_IF = 'de.bmw.infotainment.navigation.guiding.Guidance';
// (1.26.0) the route's events, asked with queryContent: answered from the demo's next turn (server.js guideStep)
const LIST_IF = 'de.bmw.infotainment.navigation.guiding.GuidanceEventList';
let NAV = { on: false, dist: 0, next: '' };
const LANES = (on, d) => (on ? { rows: [{ length: d, lanes: [{ directionToFollow: 'STRAIGHT_ON', isHighlighted: false }, { directionToFollow: 'STRAIGHT_ON', isHighlighted: false },
    { directionToFollow: 'RIGHT', isHighlighted: true }] }], carPositionLaneIndex: 1 } : { rows: [], carPositionLaneIndex: 0 });
function eventList() {
    if (!NAV.on) return { GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: [] }] };
    const d = NAV.dist >= 100 ? Math.round(NAV.dist / 50) * 50 : Math.max(0, Math.round(NAV.dist / 10) * 10);
    return { GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: [
        { distanceToDestination: 4200, maneuver: { intersection: { direction: 'RIGHT', formattedDistance: { distance: String(d), unit: 'METER' }, description: { elements: [{ text: NAV.next }] } } } }] }] };
}
// ((1.17.0) the camera's signs and the car's position too: AK HUD Info reads them only with a proxy)
// (1.32.0) the ambient light's interface: a proxy too, so its colour can be set (Ambient config's colour slots)
const LIGHT_IF = 'de.bmw.infotainment.misc.ComfortFunctionIuK';
// (1.33.0) AK Blind Spot's camera unit (its process only): the two services it asks for a side camera
const BLIND = process.argv.some((a) => /akakingj_cluster_blindspot/.test(a));
const ICAM_IF = 'de.bmw.infotainment.video.cameraproxy.ICAM2Proxy', XVIEW_IF = 'de.bmw.dass.XView3D';
const EVENT_IFACES = [OBJ_IF, TL_IF, GAP_IF, LANE_IF, 'de.bmw.dass.TrafficSignRecognition', CAM_IF, POS_IF, LIGHT_IF, PDC_IF].concat(BLIND ? [ICAM_IF, XVIEW_IF] : []);

const BUS = {};
const wrappedSignals = new WeakMap();
function fire(iface, ev, value, feedFn) {
    ((BUS[iface] || {})[ev] || []).slice().forEach((h) => { try { h.fn(value); } catch (e) { /* the app's */ } });
    const f = feedFn || huFeed();
    if (f) { try { f(iface, ev, value); } catch (e) { /* none */ } }
}
function eventSignals(sig) {
    if (!sig || typeof sig !== 'object' || typeof sig.watch !== 'function') return sig;
    if (wrappedSignals.has(sig)) return wrappedSignals.get(sig);
    // (1.43.2) defined, not assigned: an app may have its signals locked (AK Cluster ADAS 0.4.2)
    const w = Object.create(sig, Object.getOwnPropertyDescriptors({
        watch(iface, inst, handlers, log) {
            return Promise.resolve(sig.watch(iface, inst, handlers, log)).then((res) => {
                if (EVENT_IFACES.indexOf(iface) < 0 || !res || res.proxy) return res;
                const proxy = { __demoIface: iface };
                if (iface === ICAM_IF || iface === XVIEW_IF) {          // (1.33.0) read, and the state told at once
                    proxy.getValue = () => Promise.resolve(CamUnit.state());
                    setTimeout(() => CamUnit.tell(), 200);
                }
                const down = res.shutdown;
                return Object.assign(res, { proxy, available: true, error: null, shutdown() {
                    Object.keys(BUS[iface] || {}).forEach((ev) => { BUS[iface][ev] = BUS[iface][ev].filter((h) => h.proxy !== proxy); });
                    return typeof down === 'function' ? down.call(res) : Promise.resolve();
                } });
            });
        },
        proxy(iface, inst, ...a) {
            if (iface === LIST_IF) return Promise.resolve({ __demoList: true });
            if (iface === GONG_IF) return Promise.resolve({ __demoIface: GONG_IF });
            return typeof sig.proxy === 'function' ? sig.proxy(iface, inst, ...a) : Promise.reject(new Error('emulator: no SOME/IP'));
        },
        call(proxy, method, ...a) {
            if (proxy && (proxy.__demoIface === ICAM_IF || proxy.__demoIface === XVIEW_IF)) return CamUnit.call(method, a[0]);
            if (proxy && proxy.__demoIface === GONG_IF && method === 'requestGong') {
                const q = a[0] || {};
                send({ t: 'gong', type: String(q.type) });
                setTimeout(() => fire(GONG_IF, 'gongStatusChangeAndConfirmation', { identifier: q.identifier, gongHandle: q.handle, gongStatus: 'PLAYING' }), 30);
                return Promise.resolve({});
            }
            if (proxy && proxy.__demoList) return method === 'queryContent' ? Promise.resolve(eventList()) : Promise.reject(new Error('demo: ' + method + ' not here'));
            return typeof sig.call === 'function' ? sig.call(proxy, method, ...a) : Promise.reject(new Error('emulator: no SOME/IP'));
        },
        // (1.34.0) what a service's catalog has (the stub has none): the light service's left stalk switches, as on the
        // owner's car, so an app that looks before it reads (Engine Config's bc_hold.js) finds them
        loadConfig(iface, ...a) {
            if (iface === 'de.bmw.body.Light') return { iface, fields: { IndicatorSteeringColumn: { type: 's' }, IndicatorSteeringColumnComplete: { type: 's' },
                StatusFunctionsIndicators: { type: 's' }, StatusFunctionsIndicators2: { type: 's' } } };
            // (1.39.0) the car ahead and the gong player: an app looks here first, and reads nothing the car does not have
            if (iface === GAP_IF) return { iface, fields: { DataFrontVehicle: { type: 's' } } };
            if (iface === OBJ_IF) return { iface, broadcasts: { ObjectRecognition: {}, ObjectPosition: {} } };
            if (iface === GONG_IF) return { iface, methods: {} };
            return typeof sig.loadConfig === 'function' ? sig.loadConfig(iface, ...a) : null;
        },
        // (1.32.0) the ambient light's colour slot set (BMW's menu: FARBAUSWAHL_n), to the server; its status comes back
        set(proxy, field, value, ...a) {
            if (proxy && proxy.__demoIface === LIGHT_IF && field === 'ambientLightInteriorColour') {
                const m = /^FARBAUSWAHL_(\d+)$/.exec(String(value && value.controlMenuAmbientePanoramicRoofInteriorLighting));
                if (!m) return Promise.reject(new Error('demo: only the colour slot is set here'));
                send({ t: 'amb', k: 'slot', v: Number(m[1]) });
                return Promise.resolve();
            }
            return typeof sig.set === 'function' ? sig.set(proxy, field, value, ...a) : Promise.reject(new Error('emulator: no SOME/IP'));
        },
        on(proxy, ev, fn, log) {
            if (proxy && proxy.__demoIface) {
                const b = BUS[proxy.__demoIface] = BUS[proxy.__demoIface] || {};
                (b[ev] = b[ev] || []).push({ proxy, fn });
                return Promise.resolve();
            }
            return sig.on(proxy, ev, fn, log);
        },
    }));
    wrappedSignals.set(sig, w);
    wrappedSignals.set(w, w);          // (wrapped once: an app's ctx wrapped again gets the same)
    return w;
}
/* (1.17.0) the road (demo/road.js): a sign the camera passed (its one event), the car's position (Positioning
   currentLocation, degrees, once a second: kept nowhere here, handed on as it comes) */
/* (1.45.0) an app keeps a sign it read for a while (its road_signs.js: ten seconds, no passing for its zone). In a replay the log says
   when one went: the keepers the app made are made anew then (m.fresh). The app's file stays as it is */
const signKeepers = [];
function keepersOf(mod) {
    const o = {};
    ['makeTracker', 'makeZone'].forEach((n) => {
        if (typeof mod[n] !== 'function') return;
        o[n] = (...a) => { let k = mod[n](...a); const w = {}; Object.keys(k).forEach((f) => { w[f] = typeof k[f] === 'function' ? (...b) => k[f](...b) : k[f]; }); signKeepers.push(() => { k = mod[n](...a); }); return w; };
    });
    return Object.assign({}, mod, o);
}
function roadMsg(m) {
    const feed = huFeed();
    try {
        if (m.t === 'roadSign') { if (m.fresh) signKeepers.forEach((k) => k()); if (m.v) fire(CAM_IF, CAM_EV, m.v, feed); }
        // ((1.19.0) BMW's route's speed camera: its guidance active, the camera as its conclusive dart)
        else if (m.t === 'guide' && m.g) {
            const was = NAV.on;
            if (m.g.nav) NAV = { on: !!m.g.nav.on, dist: Number(m.g.nav.dist) || 0, next: String(m.g.nav.next || '') };
            if (feed) {
                feed(GUIDE_IF, 'guidanceState', m.g.state);
                feed(GUIDE_IF, 'conclusiveDart', m.g.dart);
                if (NAV.on || was) feed(GUIDE_IF, 'currentLaneGuiding', LANES(NAV.on, NAV.dist));
            }
        }
        else if (feed && m.p) feed(POS_IF, 'currentLocation', { latitude: m.p.lat, longitude: m.p.lon, coordinatesValid: true, heading: m.p.heading, fixType: 3 });
    } catch (e) { /* an app without them */ }
}
/** an app's ctx with the signals above (the rest of it as it is, read through) */
// (1.43.2) a ctx with its signals locked: a proxy may not give others in their place, so one made from it does; any other ctx as
// before (what the app writes on it goes to the ctx itself)
const locked = (o, k) => { const d = Object.getOwnPropertyDescriptor(o, k); return !!d && !d.configurable && !d.writable; };
const ctxOf = (ctx) => (ctx && typeof ctx === 'object' && ctx.signals ? locked(ctx, 'signals') ? Object.create(ctx, { signals: { value: eventSignals(ctx.signals), enumerable: true } }) : new Proxy(ctx, { get: (t, k) => (k === 'signals' ? eventSignals(t.signals) : t[k]) }) : ctx);
function wrapFeed(mod) {
    if (!mod || typeof mod.startFeed !== 'function' || own(mod.startFeed, '__demoFeed')) return mod;
    const orig = mod.startFeed;
    const startFeed = function (ctx, ...a) { return orig.call(this, ctxOf(ctx), ...a); };
    Object.defineProperty(startFeed, '__demoFeed', { value: true });
    return Object.assign({}, mod, { startFeed });
}
/* The car's slower signals, as the car hands them over (raw values, as kit/runtime/car.js and AK Cluster Plus's
   src/car/vehicle.js read them), once a second from the panel: the cluster's time and trip computer, the outside
   temperature, the drive mode, the drive battery, the engine's kind (the selected gear: above, when it changes). (Apps on data.js have them from the panel already.) */
/* ---------------- (1.42.0) the song playing on the front screen ----------------
   As the head unit says it (HmiMediaState, its instance HMI_CID: AK Cluster Plus's src/car/vehicle.js and cover.js, AK
   Cluster New's hud.js): the two tagged lines, the three rows, the main menu's lines, the time once a second (seconds),
   the cover's bytes. Again now and then, for an app that listens late. */
const SONG_IF = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
let songKey, songMeta = 0, songTick = 0, songArt = 0;
const covers = {};
function coverOf(n) {
    if (covers[n] === undefined) { try { covers[n] = fs.readFileSync(path.join(__dirname, 'web', 'assets', 'demo-cover-' + (n | 0) + '.png')); } catch (e) { covers[n] = null; } }
    return covers[n];
}
function songSignals(feed, s) {
    const now = RT(), key = s ? s.n + s.title : '';
    if (key !== songKey) { songKey = key; songMeta = songTick = songArt = 0; }
    const id = s ? s.n : 0;
    if (now - songMeta >= 3000) {
        songMeta = now;
        feed(SONG_IF, 'mainMenuMetadata', { sink: 'FRONT', trackId: id, firstLineText: s ? s.artist : '', secondLineText: s ? s.album : '', thirdLineText: s ? s.title : '' });
        feed(SONG_IF, 'playerMetadata', { sink: 'FRONT', trackId: id, firstLineText: s ? s.title : '', firstLineType: 'TITLE', secondLineText: s ? s.artist : '', secondLineType: 'ARTIST',
            threeRowText: s ? [s.artist, s.album, s.title].join('\n') : '' });
    }
    if (now - songTick >= 1000) { songTick = now; feed(SONG_IF, 'trackProgress', { sink: 'FRONT', trackId: id, hasProgress: !!s, elapsed: s ? s.elapsed : 0, total: s ? s.total : 0 }); }
    const b = s && now - songArt >= 5000 ? coverOf(s.n) : null;
    if (b) { songArt = now; feed(SONG_IF, 'coverArt', { sink: 'FRONT', trackId: id, coverArtId: id, offset: 0, totalSize: b.length, coverArt: Buffer.from(b) }); }
}
// (1.41.0) the car's states by the demo's (demo/server.js: START/STOP), and those in which the engine and gearbox units answer
const PWR_COND = { on: 'FAHREN', ignition: 'PRUEFEN_ANALYSE_DIAGNOSE', starting: 'FAHRBEREITSCHAFT_HERSTELLEN', ending: 'FAHRBEREITSCHAFT_BEENDEN', living: 'WOHNEN', parked: 'PARKEN_BN_IO' };
const unitsOff = () => !!(VEH && VEH.pwr && ['on', 'ignition', 'starting'].indexOf(VEH.pwr) < 0);
let pwrSent;
let slowAt = 0, selSent = 0, selAt = 0;
const SELECT = { P: 3, R: 2, N: 1 };
/** The selected gear as DataPowerTrain2.statusGearSelectionDrive: N 1, R 2, P 3, D / S / M with gear n: 4 + n. */
const selectOf = (v) => SELECT[v.stage] || (/^[DSM]$/.test(v.stage) && v.gear >= 1 && v.gear <= 9 ? 4 + (v.gear | 0) : 0);
// (the panel's drive modes, as the car names them)
const MODE_NAMES = { COMFORT: 'COMFORT', SPORT: 'SPORT_DYNAMIC', 'SPORT+': 'SPORT_EXPERT', SPORT_PLUS: 'SPORT_EXPERT', 'ECO PRO': 'ECO_PRO_EFFICIENT', ECO_PRO: 'ECO_PRO_EFFICIENT' };
// (a plug-in hybrid names them its own way: the eDrive mode in the name, which says plug-in hybrid to the apps)
const PHEV_MODES = { COMFORT: 'PHEV_HYBRID_STANDARD', SPORT: 'PHEV_SPORT_STANDARD', 'SPORT+': 'PHEV_SPORT_PLUS', SPORT_PLUS: 'PHEV_SPORT_PLUS', 'ECO PRO': 'PHEV_HYBRID_ECO', ECO_PRO: 'PHEV_HYBRID_ECO' };
const TANK_L = 59, ODO_KM = 12345, AVG_L100 = 8.4;
function slowSignals(feed, v) {
    const num = (x) => typeof x === 'number' && isFinite(x);
    // (1.33.0, 1.41.0) the car's own state (VehicleCondition, both copies: kit/runtime/condition.js): ready to drive (FAHREN, 10)
    // while it is switched on, an engine stopped by auto start-stop or a plug-in hybrid's electric drive too; the head
    // unit's power mode with it (Lifecycle: going to sleep once parked)
    const cond = { statusConditionVehicle: PWR_COND[v.pwr] || 'FAHREN' };
    feed('de.bmw.infotainment.lifecycle.lifecycle.Lifecycle', 'powerStateDetailed', v.pwr === 'parked' ? 'SLEEPDELAY_MODE_USER_OFF' : 'FULL_ON_USER_ON');
    feed('de.bmw.infrastructure.VehicleCondition', 'VehicleCondition', cond);
    feed('de.bmw.infrastructure.VehicleCondition', 'vehicleConditionNoCrc', cond);
    // (1.34.0) the steering wheel heating (SteeringWheelClimate heatingState: its 'heating', AK Cluster's / Plus's light
    // over AUTO H) and M MODE (MDrive controlDisplayMSystems: the CID's card MODE1_INFO road / MODE2_INFO sport, the
    // driving mode FAHRMODUS_3_DEFAULT track, as Redline's m-mode.js and AK HUD Info read it)
    feed('de.bmw.body.steeringwheelcomfort.SteeringWheelClimate', 'heatingState', { heating: !!v.wheelHeat });
    if (v.mMode) feed('de.bmw.infotainment.misc.MDrive', 'controlDisplayMSystems', {
        controlDisplayCID: v.mMode === 'sport' ? 'MODE2_INFO' : v.mMode === 'road' ? 'MODE1_INFO' : 0,
        controlDisplayDrivingMode: v.mMode === 'track' ? 'FAHRMODUS_3_DEFAULT' : 0 });
    // (1.32.0) the ambient light's colour slot (BMW's menu), as the car reports it: Ambient config's driver's colour
    if (v.amb && num(v.amb.slot)) feed(LIGHT_IF, 'statusAmbientLightInteriorColour', { statusMenuAmbientePanoramicRoofInteriorLighting: 'FARBAUSWAHL_' + v.amb.slot });
    const d = new Date();
    feed('de.bmw.infotainment.KombiIF', 'statusShowTimeDate', { statusDisplayClockTimeDate: 1, displayHour: d.getHours(), displayMinute: d.getMinutes(), displaySecond: d.getSeconds() });
    feed('de.bmw.infotainment.KombiIF', 'statusRangeTankStatus', {
        range: num(v.frange) ? Math.max(0, Math.min(4094, Math.round(v.frange))) : 4095,
        fluidLevelFuelTank: num(v.fuelPct) ? Math.max(0, Math.min(254, Math.round(TANK_L * v.fuelPct / 100))) : 255,
        mileageKilometre: num(v.odo) ? Math.max(0, Math.min(16777214, Math.floor(v.odo))) : ODO_KM,
    });
    // (1.29.0) the trip computer's distance (km, 16 bits: past 65,535 it starts again, 0xFFFF none) and driving time
    if (num(v.trip)) {
        const min = num(v.tripMin) ? Math.max(0, v.tripMin | 0) : 0;
        feed('de.bmw.infotainment.KombiIF', 'statusBordcomputerTravelData', { wayPassed: v.trip < 0 ? 0xFFFF : Math.floor(v.trip) % 65536,
            rideDurationHours: Math.floor(min / 60), rideDurationMinutes: min % 60 });
    }
    feed('de.bmw.infotainment.KombiIF', 'statusBordcomputerAverage', { consumptionAverage1BC1: Math.round(AVG_L100 * 10), statusUnitOfMeasurementConsumptionBC: 'VERBRAUCH_IN_L_S_100KM' });
    if (num(v.erange)) feed('de.bmw.infotainment.KombiIF', 'displayRangeElectricVehicle', { displayRangeElectricVehicle: Math.max(0, Math.round(v.erange)) });
    if (num(v.outside)) feed('de.bmw.infrastructure.EnvironmentalInformation', 'ExteriorTemperature', { temperatureExterior: Math.max(0, Math.min(254, Math.round((v.outside + 40) / 0.5))) });
    const mode = (v.vtype === 'phev' ? PHEV_MODES : MODE_NAMES)[String(v.driveMode || '').toUpperCase()];
    // the engine's kind (kit/runtime/engine.js reads it for its Auto: petrol or diesel; a plug-in hybrid's: HYBRIDMOTOR)
    if (v.typeEngine) feed('de.bmw.infotainment.vehicle.Vehicle2', 'statusVehiclePartType', { typeEngine: v.typeEngine });
    if (mode) feed('de.bmw.infotainment.drivingexcitement.FES', 'statusFESVehicleDynamicSwitchHMI', { actualValueModeDrivingExperience: mode });
    // (1.40.4) the gearbox oil as the car's own signal (degrees + 48): Plus, Store, M Vitals, Redline, Warm-Up read it there.
    // A degree lower in an app's first 12 s: they take it only once it has moved (some cars leave it at one number)
    if (num(v.gearbox)) feed('de.bmw.infrastructure.analytics.BasicDataSet', 'basicDataSet', { valueTemperatureTransmissionOil: Math.max(0, Math.min(254, Math.round(v.gearbox) + (process.uptime() < 12 ? 47 : 48))) });
    // the gearbox's programme (AK Cluster', Centre's and HUD Info's D / S / M letter): S and M as the car names them, else D
    feed('de.bmw.infotainment.misc.MDrive', 'dataDisplayGearbox', { displayProgramGearbox: v.stage === 'S' ? 'S_MINUS_PROGRAMM' : v.stage === 'M' ? 'M_MINUS_PROGRAMM' : 0 });
    // Auto Hold's state (AK Cluster' AUTO H at the KOMBI's place): off, on, holding the car
    const AH = ['AUTOH_NICHT_AKTIVIERT', 'AUTOH_AKTIVIERT_UND_HAELT_FAHRZEUG_NICHT', 'AUTOH_AKTIVIERT_UND_HAELT_FAHRZEUG'];
    feed('de.bmw.chassis.VehicleStabilizationManagement', 'StandStillFunction', { statusAutoH: AH[v.autoHold | 0] || AH[0] });
    // (1.28.3) the tyres as the car's TPMS sends them (AK HUD Info's tyre widget, rl_tyres.js): pressures in 0.1 bar,
    // temperatures in °C + 40, each corner's field FLH, FRH, RLH, RRH; the target the panel's tyre pressure's 2.5 bar
    if (v.tyres) {
        const TPMS = 'de.bmw.infotainment.vehicle.TPMS', F = { FL: 'FLH', FR: 'FRH', RL: 'RLH', RR: 'RRH' };
        const each = (pre, map, f) => Object.keys(F).reduce((m, c) => { if (typeof map[c] === 'number') m[pre + F[c]] = f(map[c]); return m; }, {});
        feed(TPMS, 'statusTyrePressure', each('actualValuePressureTyre', v.tyres.p, (bar) => Math.round(bar * 10)));
        feed(TPMS, 'statusTargetTyrePressure', each('targetPressureTyre', { FL: 2.5, FR: 2.5, RL: 2.5, RR: 2.5 }, (bar) => Math.round(bar * 10)));
        feed(TPMS, 'statusTyreTemperature', each('actualValueTemperatureTyre', v.tyres.t, (c) => Math.round(c + 40)));
    }
    // the speed limit and the cruise control as the head-up display gets them (DisplayDataServer.functionalLibraryData:
    // AK Cluster' and AK Cluster Plus's speed limit sign, Layouts' cruise set speed). The car fills
    // vSLISpeedValue (km/h / 5) only for a limit Speed Limit Assist has taken (ldmAdditionalSign TAKEOVER_SET) while the
    // limiter or the cruise control is on: the panel's sign is given as taken, by the limiter (on while a sign is set)
    const lim = num(v.limit) && v.limit >= 5 && v.limit <= 150 ? Math.round(v.limit / 5) : 0, set = num(v.assist) && v.assist > 0 ? Math.round(v.assist) : 0;
    // (1.16.0) the driving assistant as the owner's drives of Nov 29 2026 named it (AK Cluster' adas_assist.js):
    // the cruise control on with a set speed or the steering assist on; the steering assist's wheel and our lane's lines
    const stw = v.adas && v.adas.stw || 'off', accOn = set > 0 || stw !== 'off';
    const STW = { off: 'LDM_STW_OFF', green: 'LDM_STW_GREEN', yellow: 'LDM_STW_YELLOW', red: 'LDM_STW_RED' };
    feed('de.bmw.infotainment.displaydataserver.DisplayDataServer', 'functionalLibraryData', {
        xSpeedLimitAssist: { vSLISpeedValue: lim, ldmAdditionalSign: lim ? 'TAKEOVER_SET' : 'TAKEOVER_NOT_SET', vSLISymbol: lim ? 'LDM_VZA_VSLI_SPEED_LIMIT' : 'LDM_VZA_VSLI_NO_SYMBOL', vSLIDistanceValues: 'LDM_VSLI_DIST_OFF', vSLIAdditionalSign: 'NO_ADDITIONAL_SIGN', statusVZA: lim ? 'STATUS_ACTIVE' : 'STATUS_INACTIVE' },
        // (1.39.1) as the owner's drives: symbolACC the picture of a car ahead alone, barsColorACC the cruise control's own
        // state, accBarsHUD the distance set, 1 - 4 bars (0: off), with a car ahead or not
        activeCruiseControl: { symbolACC: (set > 0 ? v.adas && v.adas.lead : accOn) ? 'LDM_CAR_NORMAL' : 'LDM_CAR_OFF', barsColorACC: accOn ? 'LDM_ACTIVE' : 'LDM_OFF',
            accBarsHUD: accOn ? Math.max(1, Math.min(4, v.assistGap | 0 || 2)) : 0 },
        trafficJamAssist: { steeringWheel: STW[stw] || STW.off, ldmHandsSymbol: stw === 'yellow' || stw === 'red' ? 'LDM_HANDS_ON' : 'LDM_HANDS_OFF',
            laneMarkingLeft: stw === 'green' ? 'LDM_LINE_GREEN_CONTINOUS' : 'LDM_LINE_OFF', laneMarkingRight: stw === 'green' ? 'LDM_LINE_GREEN_CONTINOUS' : 'LDM_LINE_OFF' },
        statusLimiter: lim ? 'STATUS_ACTIVE' : 'STATUS_INACTIVE',
        cruiseCtrlSpeedHUD: set,
        // ((1.17.1) the speed the head-up display shows: AK HUD Info's road driven since a sign was read, its distance left)
        speed: { kmH: num(v.speed) ? Math.max(0, Math.round(v.speed)) : 0 },
    });
    // (1.16.0) the speed limit sign the front camera read (de.bmw.dass.TrafficSignRecognition, about twice a second on the
    // car; presentClassLimitSpeed x 5): the cluster apps take their sign from it (no sign: none sent, they keep the last a while)
    if (lim) fire('de.bmw.dass.TrafficSignRecognition', 'TrafficSignRecognition', { presentClassLimitSpeed: lim, nextClassLimitSpeed: 254, countryCodingTrafficSign: 7 }, feed);
    if (num(v.soc)) feed('de.bmw.infotainment.drivingexcitement.Efficiencytainment2', 'statusChargeOfBatteryHybrid', { displayChargingConditionHighVoltageStorage: Math.max(0, Math.min(100, Math.round(v.soc))) });
}
const fresh = () => VEH && RT() - vehAt < 3000;
const CORE = ['rpm', 'speed', 'gear', 'gLong', 'gLat', 'coolant', 'oil', 'torque', 'throttle'];

function panelSim(RealSim) {
    /* kit/sim.js's class: sample() the panel's car (its own drive until the server sends one) */
    return class PanelSim extends RealSim {
        sample(now) {
            const own = super.sample(now);
            if (!fresh()) return own;
            const v = VEH, o = {};
            Object.keys(v).forEach((k) => { if (typeof v[k] === 'number' || typeof v[k] === 'string' || typeof v[k] === 'boolean') o[k] = v[k]; });
            CORE.forEach((k) => { if (typeof v[k] !== 'number') o[k] = own[k]; });
            o.throttle = typeof v.pedal === 'number' ? v.pedal / 100 : own.throttle;   // (sim.js: 0..1, the pedal)
            o.gear = /^[DSM]$/.test(v.stage) ? Math.max(1, v.gear | 0) : 0;
            return o;
        }
    };
}

/* the readings data.js has from the car's other services and the engine unit: the panel's over its demo values */
const OVER = ['boostActual', 'boostTarget', 'iat', 'gearbox', 'outside', 'timing', 'hpfp', 'lpfp', 'pedal', 'throttle', 'fuelPct', 'fuelLevel',
    'frange', 'trange', 'steer', 'yaw', 'driveMode', 'mode', 'stage', 'soc', 'kw', 'battTemp', 'battMin', 'battMax', 'erange'];
function wrapData(mod) {
    if (!mod || typeof mod.startData !== 'function' || own(mod.startData, '__demoData')) return mod;
    const orig = mod.startData;
    const startData = function (ctx, ...a) {
        const D = orig.call(this, ctxOf(ctx), ...a);
        if (!D || typeof D.data !== 'function') return D;
        const data = D.data.bind(D);
        D.data = function () {
            const o = data();
            if (!fresh() || !o) return o;
            const v = VEH;
            OVER.forEach((k) => { if (v[k] !== undefined && v[k] !== null) o[k] = v[k]; });
            if (v.tyres) o.tyres = v.tyres;
            if (typeof o.iat === 'number' && typeof o.outside === 'number') o.iatRise = o.iat - o.outside;
            if (typeof v.fuelPct === 'number') { o.fuelPct = v.fuelPct; o.fuelPctFrom = 'engine'; }
            if (typeof o.kw === 'number') { o.kwOut = Math.max(0, o.kw); o.kwIn = Math.max(0, -o.kw); }
            return o;
        };
        return D;
    };
    Object.defineProperty(startData, '__demoData', { value: true });
    return Object.assign({}, mod, { startData });
}

/* ---------------- the cluster: the real client with no socket ---------------- */
const clients = [];
function demoRender(mod) {
    if (!mod || typeof mod.ClusterRender !== 'function' || own(mod.ClusterRender, '__demoRender')) return mod;
    const Real = mod.ClusterRender;
    class DemoRender extends Real {
        constructor(app, p) { super(app, p); this._demoN = clients.length; clients.push(this); this._rev = new Map(); }
        connect() {
            this.closed = false;
            if (this.ready) return;
            this.connected = true; this.ready = true; this.backend = 'demo'; this.targets = 'panel map hud';
            // (1.37.0) AK Cluster Store asks the map's size and whether layers can host it, before it opens its map window
            if (APP_ID === 'idv7lol') { this.targets = 'panel:1920x720,map:1088x480,hud:800x480'; this.hostLayers = true; }
            setImmediate(() => { if (!this.closed) { this.emit('ready'); this.emit('target', 'panel', 'shown', this.app, '', false, false); } });
        }
        close() { this.closed = true; this.ready = false; this.connected = false; }
        _open() {}
        _write() {}
        _send() {}
        _pump() {}
        status() { setImmediate(() => this.emit('status', 'MGU demo: the cluster drawn on the PC')); }
        host(ref, opts, ...a) {
            const ok = super.host(ref, opts, ...a);
            if (ok && APP_ID === 'idv7lol' && typeof ref === 'string') setImmediate(() => { if (!this.closed) this.emit('hosting', opts.target, { into: ref, target: opts.target, state: 'live' }); });
            return ok;
        }
        pixels(ref, rects, px) { const ok = super.pixels(ref, rects, px); if (ok) this._rev.set(ref, (this._rev.get(ref) || 0) + 1); return ok; }
    }
    Object.defineProperty(DemoRender, '__demoRender', { value: true });
    return Object.assign({}, mod, { ClusterRender: DemoRender });
}

/* every ~33 ms: the layers of every client, the shaders and pixels only when new (the server keeps them for the page) */
const fsIds = new Map();
const sentRev = new Map();
let lastJson = '';
/** (1.42.0) the renderer's word that a layer is on the cluster ('shown', once its pictures are there; 'hidden'): AK Cluster
 *  Plus shows the figures of ID6, ID8, Apex, Vetro and Notte once their ground's is, else only after 4 s */
function layerStates() {
    clients.forEach((c) => {
        if (c.closed) return;
        c.layers.forEach((l, ref) => {
            if (l.kind === 'asset') return;
            const o = l.opts, vis = o.visible !== false && o.visible !== 0;
            const st = !vis ? 'hidden' : Object.keys(l.binds || {}).every((k) => { const a = c.layers.get(l.binds[k].asset); return a && a.image && a.have; }) ? 'shown' : null;
            if (!st || st === (l._demoSt || 'hidden')) return;
            l._demoSt = st;
            try { c.emit('layer', ref, st, ''); } catch (e) { /* the app's own */ }
        });
    });
}
function snapshot() {
    if (!clients.length) return;
    const fsNew = {};
    const layers = [];
    clients.forEach((c, ci) => {
        if (c.closed) return;
        c.layers.forEach((l, ref) => {
            const o = l.opts, key = ci + ':' + ref;
            const L = { k: key, kind: l.kind, target: o.target };
            if (l.kind === 'asset') {
                Object.assign(L, { w: o.w, h: o.h, fmt: o.format || 'rgba8', smp: o.sampling || 'nearest' });
            } else {
                Object.assign(L, { cls: o.klass || 'content', z: o.z || 0, x: o.x || 0, y: o.y || 0, w: o.w || 0, h: o.h || 0, vis: o.visible !== false && o.visible !== 0, op: o.opacity === undefined ? 1 : o.opacity });
                if (o.contend) L.contend = 1;
                // (1.37.0) a layer turned about its pivot (degrees clockwise; the pivot in the layer's px, else its middle)
                if (Number(o.rotate)) { L.rot = Number(o.rotate); if (o.px !== undefined) L.px0 = Number(o.px); if (o.py !== undefined) L.py0 = Number(o.py); }
                if (l.kind === 'effect') {
                    let id = fsIds.get(o.fs);
                    if (id === undefined) { id = APP_ID + '#' + fsIds.size; fsIds.set(o.fs, id); fsNew[id] = o.fs; }
                    L.fs = id;
                    if (o.vs) L.vs = o.vs;
                    L.u = {};
                    Object.keys(l.uniforms).forEach((uk) => { const m = l.uniforms[uk]; if (!m.part) L.u[m.name] = [String(m.v).split(' ').map(Number), m.type || '']; });
                    L.b = {};
                    Object.keys(l.binds).forEach((bk) => { const b = l.binds[bk]; L.b[b.msg.sampler] = ci + ':' + b.asset; });
                    if (l.anims && l.anims.size) L.anims = Array.from(l.anims.values()).map((a) => ({ p: a.property, n: a.name, keys: a.keys, loop: a.loop, i: a.interp }));
                } else if (l.kind === 'image') {
                    Object.assign(L, { iw: l.iw, ih: l.ih });
                }
            }
            if (l.image && l.have) {
                const rev = c._rev.get(ref) || 0;
                L.rev = rev;
                if (sentRev.get(key) !== rev) { sentRev.set(key, rev); L.px = l.image.toString('base64'); }
            }
            layers.push(L);
        });
    });
    // (1.22.0) the map's window an app hosts the map in (cluster-render's host('panel', { target: 'map', ... }): AK
    // AK Cluster' map_host.js, Waze's frame since 0.60) - the page puts the map's picture there; none while not shown
    let mapHost = null;
    clients.forEach((c) => {
        const h = !c.closed && c.layerHosts && c.layerHosts.get('map');
        if (h && h.into === 'panel' && h.msg && h.msg.shown && h.msg.w > 0 && h.msg.h > 0) mapHost = { x: h.msg.x, y: h.msg.y, w: h.msg.w, h: h.msg.h };
    });
    const msg = { t: 'cluster', app: APP_ID, layers, fsNew, mapHost };
    const j = JSON.stringify(msg);
    if (j === lastJson) return;
    lastJson = j;
    send(msg);
}
setInterval(() => { snapshot(); try { layerStates(); } catch (e) { /* never the app's trouble */ } }, 33).unref();

/* ---------------- the engine unit (AK Cluster Plus, Redline, AK HUD Info) ---------------- */
// (their readings the bus does not carry are asked of the engine unit, UDS 22, through the kit's read-only link:
// ID8's src/car/engine.js, Redline's and HUD Info's knock.js / dme_values.js. Here the panel answers the first
// identifier of each, as the car's DME would; every other one, and anything but a read, is refused. Only in those
// apps' processes: the others keep their own demo. 1.30.0: Redline and HUD Info too, for the knock test.)
const ID8 = process.argv.some((a) => /akakingj_cluster_id8|akakingj_cluster_info|[\\/]redline([\\/]|$)|live_adjustments/.test(a));
/** (1.34.0) the body controller (0x40) as a BDC_G05: its index (F150) and the steering wheel's MFL keys (E4B4
 *  LENKRAD_MFL_TASTEN, 18 bytes, STAT_FGR_OFF at 5: the cruise control's Cancel, 01 while held); D081 (a BDC_G11's)
 *  refused, as on a G05 BDC. For Engine Config's steering wheel shortcut (cancel_hold.js). */
function bdcReply(did) {
    if (did === 0xF150) return [0x0F, 0x26, 0x80];
    if (did === 0xE4B4) { const b = new Array(18).fill(0); b[5] = VEH && VEH.keys && VEH.keys.cancel ? 1 : 0; return b; }
    return null;
}
/** (1.40.4) the gearbox unit (0x18): its oil temperature (6000, degrees + 40); its voltages are left to the engine unit's */
const egsReply = (did) => { if (unitsOff()) return null; const t = fresh() ? VEH.gearbox : null; return did === 0x6000 && typeof t === 'number' ? [Math.max(0, Math.min(255, Math.round(t) + 40))] : null; };
const AMB_HPA = 1013;
function dmeReply(did) {
    if (unitsOff()) return null;
    const v = fresh() ? VEH : {}, on = (typeof v.rpm === 'number' ? v.rpm : 800) > 400;
    const bytes = (n, raw) => { raw = Math.max(0, Math.min(Math.pow(256, n) - 1, Math.round(raw))); const b = []; for (let i = n - 1; i >= 0; i--) b.push((raw >> (8 * i)) & 0xff); return b; };
    const is = (n) => typeof n === 'number' && isFinite(n), kpa = (bar) => 101 + bar * 100;
    switch (did) {
        // (1.40.5) the identifiers the apps ask first now (their app.json's config.dme): the intake air's F40F above all
        case 0xF40F: return bytes(1, (is(v.iat) ? v.iat : 31) + 40);                                          // intake air, C
        case 0xF423: return is(v.hpfp) ? bytes(2, v.hpfp * 10) : null;                                        // fuel rail, bar
        case 0xF40A: return is(v.lpfp) ? bytes(1, v.lpfp / 0.03) : null;                                      // low-pressure fuel, bar
        case 0xF40E: return is(v.timing) ? bytes(1, (v.timing + 64) * 2) : null;                              // ignition angle, degrees
        case 0x5814: return is(v.pedal) ? bytes(2, v.pedal / 0.01220703) : null;                              // accelerator, %
        case 0x4600: return is(v.throttle) ? bytes(2, v.throttle * 128) : null;                               // throttle valve, %
        case 0xF42F: return is(v.fuelPct) ? bytes(1, v.fuelPct * 2.55) : null;                                // tank, %
        case 0xF433: return bytes(1, 101);                                                                    // barometer, kPa
        case 0x580B: return is(v.boostActual) ? bytes(2, kpa(v.boostActual) * 256) : null;                    // boost, kPa absolute
        case 0x4AB0: return is(v.boostTarget) ? bytes(2, kpa(v.boostTarget) * 256) : null;                    // boost asked for
        case 0x580F: return bytes(1, ((typeof v.iat === 'number' ? v.iat : 31) + 48) / 0.75);                 // intake air, C
        case 0x5853: return bytes(2, (on ? 14.2 : 12.4) * 1000);                                              // battery, mV
        case 0x4436: return bytes(2, AMB_HPA + (on ? 1500 + Math.min(3000, (v.rpm || 0) * 0.6) : 0));        // oil, hPa absolute
        case 0x4201: return bytes(2, AMB_HPA / 0.0390625);                                                    // ambient, hPa
        // (1.31.0) knock: the knock control's ignition retard (s8 x 0.375 degrees) and knock detected (0 / 1): the panel's test
        case 0x554C: { const r = on && v.knock ? Number(v.knock.retard) || 0 : 0; const n = Math.round(r / 0.375); return [n < 0 ? n + 256 : n]; }
        case 0x4A36: return [on && v.knock && v.knock.flag ? 1 : 0];
        default: return null;
    }
}
function demoDiag(mod) {
    class DemoDiag {
        constructor() { this.misses = {}; }
        async init() { return this; }
        get available() { return true; }
        get ready() { return true; }
        get busy() { return false; }
        silent() { return false; }
        wake() { this.misses = {}; }
        cancel() {}
        on() { return this; }
        // (1.34.0) kit/runtime/readonly-diag.js read / readMany: one or several 22 identifiers (Engine Config's wheel hold)
        read(ecu, did, ms) { return this.readMany(ecu, [did], ms); }
        async readMany(ecu, dids) {
            const out = [0x62];
            for (const did of dids) {
                const r = ecu === 0x12 ? dmeReply(did) : ecu === 0x40 ? bdcReply(did) : ecu === 0x18 ? egsReply(did) : null;
                if (r) out.push((did >> 8) & 0xFF, did & 0xFF, ...r);
            }
            return out.length > 1 ? out : [0x7F, 0x22, 0x31];
        }
        async physical(ecu, sid, data) {
            const did = sid === 0x22 && data && data.length >= 2 ? (data[0] << 8) | data[1] : -1;
            const r = ecu === 0x12 && did >= 0 ? dmeReply(did) : ecu === 0x40 && did >= 0 ? bdcReply(did) : ecu === 0x18 && did >= 0 ? egsReply(did) : null;
            return r ? [0x62, data[0], data[1]].concat(r) : [0x7F, sid, 0x31];
        }
    }
    return Object.assign({}, mod, { ReadOnlyDiag: DemoDiag });
}

/* ---------------- (1.33.0) AK Blind Spot: the car's camera unit and the video program ----------------
   The app (myapp-cluster apps/akakingj_cluster_blindspot) asks the 360 camera unit for a side camera (ICAM2Proxy:
   clientAttach -> cookie, changeState { cookie, desiredState: { application, mode, perspective } }, clientDetach; or
   XView3D.changePerspective { xView3DState }), and tells its video program (native/szs-sidecam, a unix socket at
   /dev/shm/szs-sidecam/sidecam.sock, one JSON object a line) what to draw on the cluster's map: { op: 'show', camera,
   lease, box, zoom, across, down, mirror } / { op: 'hide' }; the program answers its state { shown, fps, size, camera,
   map, fault }. Here both are the demo's, in the app's process only: the unit takes any state asked (its notification
   ~150 ms later, as the names or numbers it was asked in), the program shows the side once the unit gives it
   (drive recorder 50/51, perspective 3 left, 4 right, 6 both) and sends the server what to draw ({t:'sidecam'}: the page
   draws a side camera's picture in the map's place, web/mapview.js), hiding it when the lease runs out. */
const SIDECAM_SOCK = '/dev/shm/szs-sidecam/sidecam.sock';
const CamUnit = (() => {
    let st = { application: 'OFF', mode: 0, perspective: 0 }, cookies = 0;
    const tell = () => {
        const feed = huFeed();
        if (!feed) return;
        try { feed(ICAM_IF, 'currentState', st); feed(XVIEW_IF, 'CurrentState', st); } catch (e) { /* not watched */ }
    };
    const set = (d) => {
        if (!d || typeof d !== 'object') return Promise.reject(new Error('demo camera: no state'));
        st = { application: d.application, mode: d.mode === undefined ? 0 : d.mode, perspective: d.perspective };
        setTimeout(() => { tell(); Sidecam.check(); }, 150);
        return Promise.resolve({});
    };
    return {
        state: () => st, tell,
        call(method, arg) {
            if (method === 'clientAttach') return Promise.resolve({ cookie: ++cookies });
            if (method === 'clientDetach') return Promise.resolve({});
            if (method === 'changeState') return set(arg && arg.desiredState);
            if (method === 'changePerspective') return set(arg && arg.xView3DState);
            return Promise.reject(new Error('demo camera: ' + method + ' not here'));
        },
        /** does it give this side's camera now? (as the app's camera.js: the drive recorder, alone or both in turn) */
        gives(side) {
            const app = st.application, view = Number(st.perspective);
            const rec = app === 51 || app === 50 || app === 'DR_ACTIVE' || app === 'DR_STANDBY';
            return rec && (view === (side === 'left' ? 3 : 4) || view === 6);
        },
    };
})();
const Sidecam = (() => {
    const { Duplex } = require('stream');
    let show = null, showAt = 0, sentKey = '', sentAt = 0, sock = null;
    const stateNow = () => {
        const on = !!show && CamUnit.gives(show.camera);
        return { shown: on, fps: on ? 30 : 0, size: on ? '1280x480' : undefined, packets: on ? 1 : 0, camera: on ? show.camera : 'none',
            map: show ? (on ? 'shown' : 'waiting') : 'hidden', fault: '' };
    };
    const say = (m) => { if (sock) try { sock.push(JSON.stringify(m) + '\n'); } catch (e) { /* closed */ } };
    function check() {
        if (show && RT() - showAt > (Number(show.lease) || 1500) + 300) show = null;     // (the lease ran out)
        const st = stateNow(), pic = st.shown ? { camera: show.camera, box: show.box, zoom: show.zoom, across: show.across, down: show.down, mirror: !!show.mirror } : null;
        const key = JSON.stringify(pic);
        if (key !== sentKey || (pic && RT() - sentAt > 1000)) { sentKey = key; sentAt = RT(); send({ t: 'sidecam', show: pic }); }   // (renewed: the server drops it after 3 s)
        say({ v: 1, state: st });
    }
    function line(l) {
        let m = null;
        try { m = JSON.parse(l); } catch (e) { return; }
        if (!m || typeof m !== 'object') return;
        if (m.op === 'hello') say({ v: 1, version: 'demo', state: stateNow() });
        else if (m.op === 'show' && (m.camera === 'left' || m.camera === 'right')) { show = m; showAt = RT(); check(); }
        else if (m.op === 'hide') { show = null; check(); }
    }
    function connect() {
        let buf = '';
        const s = new Duplex({
            read() {},
            write(chunk, enc, cb) {
                buf += chunk.toString();
                const parts = buf.split('\n'); buf = parts.pop();
                parts.forEach(line); cb();
            },
        });
        s.setNoDelay = () => s; s.setKeepAlive = () => s; s.unref = () => s; s.ref = () => s;
        s.on('close', () => { if (sock === s) { sock = null; show = null; check(); } });
        sock = s;
        setImmediate(() => s.emit('connect'));
        return s;
    }
    if (BLIND) setInterval(check, 500).unref();
    return { connect, check };
})();
if (BLIND) {
    const net = require('net'), orig = net.createConnection;
    net.createConnection = net.connect = function (a, ...rest) {
        const path = typeof a === 'string' ? a : a && a.path;
        if (path === SIDECAM_SOCK) return Sidecam.connect();
        return orig.call(this, a, ...rest);
    };
}

/* ---------------- (1.32.0) Ambient config's body controller ----------------
   Its lights (apps/ambient_config/lights.js, lin.js) through the kit's Diag (UDS over the head unit's TASU link) to the
   body controller, BDC 0x40: the index (22 F150: BDC_G05), the session (22 F186), each LIN bus's 26 light records
   (22 DA5F / E3D1: location, blue, green, red, brightness, white, four faults; an empty one FF) and the writes
   (2E DA5E / E3D1: NAD (0: the whole bus), on, brightness, red, green, blue, seconds). Here the server's G20 lights
   answer (the colour each shows now), each write goes to the server ({t:'amb', k:'lin'}: the cabin picture's lines),
   and one request at a time takes about as long as on the car's gateway (~180 ms a write). Any other unit or service
   is refused (the high beam's flashes: no headlights in the demo). Only in Ambient config's process. */
const AMB = process.argv.some((a) => /ambient_config/.test(a));
function demoBdc(mod) {
    const EE = require('events');
    const lightsOf = (bus) => ((VEH && VEH.amb && VEH.amb.lights) || []).filter((l) => l.bus === bus).sort((a, b) => a.nad - b.nad);
    function records(bus) {
        const out = [];
        for (let nad = 1; nad <= 26; nad++) {
            const l = lightsOf(bus).find((x) => x.nad === nad);
            out.push.apply(out, l ? [l.loc, l.rgb[2], l.rgb[1], l.rgb[0], l.bright, 0, 0, 0, 0, 0] : [0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        }
        return out;
    }
    class DemoBdc extends EE {
        constructor(signals, log) { super(); this.log = log; this.quiet = false; this.busyLog = true; this._q = Promise.resolve(); }
        async init() { return this; }
        get available() { return true; }
        parked() { return false; }
        wake() {}
        cancel() {}
        async functional(sid, data) {
            const m = new Map();
            if (sid === 0x22 && data && data[0] === 0xf1 && data[1] === 0x50) m.set(0x40, [0x62, 0xf1, 0x50, 0x0f, 0x26, 0x80]);
            return m;
        }
        physical(target, sid, data) {
            const d = Array.prototype.slice.call(data || []);
            const p = this._q.then(() => new Promise((res) => setTimeout(() => res(this._answer(target, sid, d)), sid === 0x2e ? 180 : 350)));
            this._q = p.catch(() => {});
            return p;
        }
        _answer(target, sid, d) {
            if (target !== 0x40) return [0x7f, sid, 0x11];
            const did = (d[0] << 8) | d[1];
            if (sid === 0x22) {
                if (did === 0xf150) return [0x62, 0xf1, 0x50, 0x0f, 0x26, 0x80];
                if (did === 0xf186) return [0x62, 0xf1, 0x86, 0x01];
                if (did === 0xda5f || did === 0xe3d1) {
                    if (!VEH || !VEH.amb) return [0x7f, 0x22, 0x21];              // (busy: not yet, it asks again)
                    return [0x62, d[0], d[1]].concat(records(did === 0xda5f ? 0 : 1));
                }
                return [0x7f, 0x22, 0x31];
            }
            if (sid === 0x2e && (did === 0xda5e || did === 0xe3d1) && d.length >= 9) {
                send({ t: 'amb', k: 'lin', bus: did === 0xda5e ? 0 : 1, nad: d[2], on: d[3], bright: d[4], rgb: [d[5], d[6], d[7]], secs: d[8] });
                return [0x6e, d[0], d[1]];
            }
            return [0x7f, sid, sid === 0x2e ? 0x31 : 0x11];
        }
    }
    return Object.assign({}, mod, { Diag: DemoBdc });
}

/* ---------------- the hooks, by the module's file ---------------- */
// (marks are own properties: a class's static is inherited - ClusterRender extends EventEmitter)
function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
const swapped = new WeakMap();
function swap(mod, make) { if (!swapped.has(mod)) swapped.set(mod, make(mod)); return swapped.get(mod); }
const load = Module._load;
const ours = function (request, parent, isMain) {
    // hu-stub.js's EventEmitter: its head unit object (hu.feed) is kept, for the signals above
    if (request === 'events' && parent && /hu-stub\.js$/.test(parent.filename || '')) {
        const EE = load.apply(this, arguments);
        if (!own(EE, '__demoHu')) Object.defineProperty(EE, '__demoHu', { value: class extends EE { constructor(...a) { super(...a); if (emitters.length < 2) emitters.push(this); } } });
        return EE.__demoHu;
    }
    const mod = load.apply(this, arguments);
    let file = '';
    try { file = Module._resolveFilename(request, parent, isMain); } catch (e) { return mod; }
    const base = path.basename(file), dir = path.basename(path.dirname(file));
    if (base === 'sim.js' && dir === 'kit' && typeof mod === 'function') return swap(mod, panelSim);
    if (base === 'cluster_render_client.js' && mod && typeof mod.ClusterRender === 'function') return swap(mod, demoRender);
    if (base === 'data.js' && mod && typeof mod.startData === 'function') return swap(mod, wrapData);
    if (base === 'road_signs.js' && mod && typeof mod.makeTracker === 'function') return swap(mod, keepersOf);      // (1.45.0)
    if (base === 'adas_feed.js' && mod && typeof mod.startFeed === 'function') return swap(mod, wrapFeed);
    if (base === 'readonly-diag.js' && ID8 && mod && typeof mod.ReadOnlyDiag === 'function') return swap(mod, demoDiag);
    if (base === 'diag.js' && AMB && mod && typeof mod.Diag === 'function') return swap(mod, demoBdc);
    return mod;
};
/* (1.17.0) every app's ctx with the events above, not only the modules wrapped here: hu-stub.js answers require('kit/mgu')
   in its own Module._load (set over this one), its run(impl) given here an impl whose start(ctx) and background(bg)
   get the signals with the events (AK HUD Info's camera signs, light and position) */
const MGU_RE = /kit[\\/]mgu$/;
function wrapImpl(impl) {
    if (!impl || (typeof impl !== 'object' && typeof impl !== 'function')) return impl;
    return new Proxy(impl, { get(t, k) {
        const v = t[k];
        if (k === 'start' && typeof v === 'function') return function (ctx, ...a) { return v.call(t, ctxOf(ctx), ...a); };
        if (k === 'background' && typeof v === 'function') return function (bg, ...a) { return v.call(t, bg && typeof bg === 'object' && bg.signals ? Object.assign({}, bg, { signals: eventSignals(bg.signals) }) : bg, ...a); };
        return v;
    } });
}
const mguWrapped = new WeakMap();
function wrapMgu(m) {
    if (!m || typeof m !== 'object' || typeof m.run !== 'function' || own(m, '__demoMgu')) return m;
    if (!mguWrapped.has(m)) {
        const run = m.run, w = Object.assign({}, m, { run: (impl, ...a) => run.call(m, wrapImpl(impl), ...a) });
        Object.defineProperty(w, '__demoMgu', { value: true });
        mguWrapped.set(m, w);
    }
    return mguWrapped.get(m);
}
let outer = null;
Object.defineProperty(Module, '_load', { configurable: true, enumerable: true,
    get() { return outer || ours; },
    set(fn) {
        if (fn === ours || typeof fn !== 'function') { outer = fn === ours ? null : fn; return; }
        outer = function (request) { const r = fn.apply(this, arguments); return typeof request === 'string' && (MGU_RE.test(request) || request === './kit/mgu') ? wrapMgu(r) : r; };
    } });
