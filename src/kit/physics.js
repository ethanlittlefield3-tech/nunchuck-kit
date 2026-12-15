// ---------- physics: Rapier (WebAssembly, built in to the page), stepped at a fixed 60 Hz ----------
// Why Rapier over cannon-es: it is several times faster, has a real character controller (stairs, slopes, sliding
// along walls, pushing crates), stays stable with stacks and ropes, and the -compat build carries its WASM inside
// the JavaScript, so the game still ships as one file.
//
// Pattern for the studio's host-authoritative games:
//   - Every player's browser builds the same static level (createLevel) and moves its own character locally, so
//     walking never waits on the network.
//   - Only the host runs dynamic bodies (crates, cars, ragdolls). Everyone else gets their positions in snapshots
//     and holds them as kinematic bodies, so their character still bumps into them.
//   - The host holds every remote player as a kinematic body too, so a friend walking into a crate pushes it.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export { RAPIER };
const STEP = 1 / 60;

export async function createPhysics({ gravity = -20 } = {}) {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: gravity, z: 0 }); world.timestep = STEP;
  const P = { world, RAPIER, links: [], acc: 0, alpha: 1, gravity };

  // fixed step: the same physics at 30 fps and 144 fps. Returns how far between two steps the screen is (for smoothing)
  P.step = (dt, before) => {
    P.acc = Math.min(P.acc + dt, STEP * 5);
    while (P.acc >= STEP) { for (const l of P.links) if (l.body.isDynamic()) { const t = l.body.translation(), r = l.body.rotation(); l.prev.set(t.x, t.y, t.z); l.prevQ.set(r.x, r.y, r.z, r.w); } before && before(STEP); world.step(); P.acc -= STEP; }
    P.alpha = P.acc / STEP; P.sync(); return P.alpha;
  };
  // copy each linked body onto its mesh, blending the last two steps for dynamic ones so motion is smooth on 144 Hz screens
  const V = new THREE.Vector3(), Qn = new THREE.Quaternion();
  P.sync = () => {
    for (const l of P.links) {
      const t = l.body.translation(), r = l.body.rotation();
      if (l.body.isDynamic()) { l.obj.position.lerpVectors(l.prev, V.set(t.x, t.y, t.z), P.alpha); l.obj.quaternion.slerpQuaternions(l.prevQ, Qn.set(r.x, r.y, r.z, r.w), P.alpha); }
      else { l.obj.position.set(t.x, t.y, t.z); l.obj.quaternion.set(r.x, r.y, r.z, r.w); }
    }
  };
  P.link = (body, obj) => { const t = body.translation(); P.links.push({ body, obj, prev: new THREE.Vector3(t.x, t.y, t.z), prevQ: new THREE.Quaternion() }); return body; };
  P.unlink = body => { P.links = P.links.filter(l => l.body !== body); };
  P.remove = body => { P.unlink(body); world.removeRigidBody(body); };

  // a box that never moves (floors, walls, ramps). Pass a mesh to use its size and placement, or { size, pos, rot }
  P.staticBox = ({ mesh, size, pos = [0, 0, 0], rot = [0, 0, 0], friction = 0.8, groups }) => {
    if (mesh) { mesh.geometry.computeBoundingBox(); const s = mesh.geometry.boundingBox.getSize(new THREE.Vector3()).multiply(mesh.scale); size = [s.x, s.y, s.z]; pos = mesh.position.toArray(); rot = [mesh.rotation.x, mesh.rotation.y, mesh.rotation.z]; }
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot));
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(...pos).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
    const d = RAPIER.ColliderDesc.cuboid(size[0] / 2, size[1] / 2, size[2] / 2).setFriction(friction); if (groups != null) d.setCollisionGroups(groups);
    world.createCollider(d, body); return body;
  };
  // a static triangle mesh from any geometry (imported level pieces): exact but costlier, use boxes where you can
  // groups (optional, on any static shape and on a character): Rapier interaction groups, so some bodies can ignore some shapes
  P.staticMesh = (mesh, groups) => {
    // read each corner through the attribute, so packed (quantized) models come out at their true size too
    mesh.updateMatrixWorld(); const pa = mesh.geometry.attributes.position, n = pa.count, pos = new Float32Array(n * 3), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pa, i).applyMatrix4(mesh.matrixWorld); pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z; }
    const idx = mesh.geometry.index ? Uint32Array.from(mesh.geometry.index.array) : Uint32Array.from({ length: n }, (_, i) => i);
    if (idx.length < 3 || idx.length % 3 || !pos.every(Number.isFinite)) return null; // lines, points or a broken mesh: nothing to stand on
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed()), d = RAPIER.ColliderDesc.trimesh(pos, idx); if (groups != null) d.setCollisionGroups(groups);
    world.createCollider(d, body); return body;
  };
  // a box that falls, tumbles and gets pushed. kinematic: true for a client's copy of a host-owned body
  P.box = ({ mesh, size, pos, mass = 1, kinematic = false, friction = 0.7, restitution = 0.1 }) => {
    const d = (kinematic ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true)).setTranslation(...pos);
    const body = world.createRigidBody(d);
    world.createCollider(RAPIER.ColliderDesc.cuboid(size[0] / 2, size[1] / 2, size[2] / 2).setMass(mass).setFriction(friction).setRestitution(restitution), body);
    if (mesh) P.link(body, mesh); return body;
  };
  P.ball = ({ mesh, r, pos, mass = 1, kinematic = false }) => {
    const body = world.createRigidBody((kinematic ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.dynamic()).setTranslation(...pos));
    world.createCollider(RAPIER.ColliderDesc.ball(r).setMass(mass).setRestitution(0.4), body); if (mesh) P.link(body, mesh); return body;
  };

  // ---- a walking character: capsule on Rapier's character controller (steps, slopes, snaps to the ground) ----
  P.character = ({ pos = [0, 2, 0], radius = 0.4, height = 1.8, step = 0.4, slope = 50, push = true, groups } = {}) => {
    const half = height / 2 - radius;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos[0], pos[1] + height / 2, pos[2]));
    const col = world.createCollider(RAPIER.ColliderDesc.capsule(half, radius), body);
    const ctl = world.createCharacterController(0.02);
    ctl.enableAutostep(step, 0.2, false); ctl.enableSnapToGround(0.3); ctl.setMaxSlopeClimbAngle(slope * Math.PI / 180); ctl.setMinSlopeSlideAngle((slope + 5) * Math.PI / 180);
    ctl.setApplyImpulsesToDynamicBodies(push); ctl.setCharacterMass(80);
    const C = { body, col, ctl, vy: 0, grounded: false, height, groups };
    // move by a horizontal velocity (m/s) for one step; gravity and jumping are handled here
    C.move = (vx, vz, dt, jump = 0) => {
      if (C.grounded && jump > 0) C.vy = jump; C.vy += gravity * dt; if (C.grounded && C.vy < 0 && !jump) C.vy = -1;
      ctl.computeColliderMovement(col, { x: vx * dt, y: C.vy * dt, z: vz * dt }, undefined, groups);
      const m = ctl.computedMovement(), t = body.translation(); C.grounded = ctl.computedGrounded();
      if (C.grounded && C.vy < 0) C.vy = 0; if (m.y < C.vy * dt * 0.5 && C.vy > 0) C.vy = 0; // bumped a ceiling
      body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
    };
    C.feet = () => { const t = body.translation(); return { x: t.x, y: t.y - height / 2, z: t.z }; };
    C.teleport = (x, y, z) => { body.setTranslation({ x, y: y + height / 2, z }, true); C.vy = 0; };
    C.free = () => { world.removeCharacterController(ctl); world.removeRigidBody(body); };
    return C;
  };

  // first thing a ray from (o) along (d) hits within (max) metres: { point, normal, collider, body } or null
  P.ray = (o, d, max = 100, exclude) => {
    const ray = new RAPIER.Ray(o, d), hit = world.castRayAndGetNormal(ray, max, true, undefined, undefined, exclude);
    if (!hit) return null; const p = ray.pointAt(hit.timeOfImpact);
    return { point: p, normal: hit.normal, collider: hit.collider, body: hit.collider.parent(), toi: hit.timeOfImpact };
  };
  return P;
}
