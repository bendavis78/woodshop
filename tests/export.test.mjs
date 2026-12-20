// Export: joints found by contact, earlywood skins closed, fuzz only on free sides, the recess, the project files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {box, kumiko} from './helpers.mjs';
import {analyse} from '../app/js/tasks.js';
import {pack} from '../app/js/layout.js';
import {genLog, PDEF} from '../app/js/log.js';
import {volume} from '../app/js/mesh.js';
import {contactMeshes, fuzzFaces, buildPart, exportProject, loadManifold, EXPORT_DEF, MERGE} from '../app/js/export.js';

const L = genLog(PDEF), k = .5;
const named = (name, m) => ({name, ...m});
// every directed edge has its reverse: a closed surface
function closed(m) {
  const E = new Map(), f = m.f;
  for (let t = 0; t < f.length; t += 3) for (let j = 0; j < 3; j++) { const a = f[t+j], b = f[t+(j+1)%3], key = a+','+b; E.set(key, (E.get(key) || 0) + 1); }
  for (const [key, n] of E) { const [a, b] = key.split(','); if (E.get(b+','+a) !== n) return false; }
  return true;
}
const area = (m, pick) => { let s = 0; const v = m.v, f = m.f;
  for (let t = 0; t < f.length; t += 3) { const a = 3*f[t], b = 3*f[t+1], c = 3*f[t+2];
    const e1 = [v[b]-v[a], v[b+1]-v[a+1], v[b+2]-v[a+2]], e2 = [v[c]-v[a], v[c+1]-v[a+1], v[c+2]-v[a+2]];
    const n = [e1[1]*e2[2]-e1[2]*e2[1], e1[2]*e2[0]-e1[0]*e2[2], e1[0]*e2[1]-e1[1]*e2[0]], l = Math.hypot(...n);
    if (!pick || pick(n.map(x => x/l))) s += l/2; } return s; };

test('contact: faces that touch another part are joints, the rest are free', () => {
  const parts = [named('a', box([0,0,0], [20,20,10])), named('b', box([20,0,0], [40,20,10])), named('far', box([0,50,0], [10,60,10]))];
  const cm = contactMeshes(parts);
  // the 20×10 end, plus the strip of each side face within the contact distance of the other part's edge
  for (const m of cm.slice(0, 2)) assert.ok(area(m) >= 200 && area(m) < 200 + 60*.5, `joint area ${area(m)}`);
  assert.equal(cm[2].f.length, 0);
});

test('a part on its own: closed earlywood skins, fuzzy sides, recessed by the fuzz', async () => {
  const MF = await loadManifold(), parts = [named('slab', box([0,0,0], [80,40,6]))]; analyse(parts);
  const pl = pack(parts, k, L)[0], t0 = performance.now();
  const b = buildPart(parts, 0, pl, k, L, [], EXPORT_DEF, MF);
  const kinds = b.mods.map(m => m.name);
  console.log('slab', {mods: kinds, tris: b.mods.map(m => m.f.length/3), ms: (performance.now() - t0).toFixed(0)});
  assert.deepEqual(kinds, ['grain top', 'grain', 'grain edge']);
  for (const m of b.mods) assert.ok(closed(m), `${m.name} is closed`);
  assert.ok(b.recessed);
  // the recess takes fuzz × (earlywood share of the side area), give or take
  const v0 = 80*40*6, v1 = volume(b.part.v, b.part.f), side = 2*(80+40)*6;
  assert.ok(v1 < v0 && v1 > v0 - side*.22, `volume ${v0} -> ${v1.toFixed(1)}`);
  // the top skin hangs straight down from the top face: its depth is DEPTH + OUT, its footprint the top's earlywood
  const zs = []; for (let i = 2; i < b.mods[0].v.length; i += 3) zs.push(b.mods[0].v[i]);
  assert.ok(Math.abs(Math.max(...zs) - Math.min(...zs) - .9) < 1e-3);
});

test('excluded faces get no fuzz', async () => {
  const MF = await loadManifold(), parts = [named('slab', box([0,0,0], [80,40,6]))]; analyse(parts);
  const pl = pack(parts, k, L)[0];
  const all = Array.from({length: parts[0].f.length/3}, (_, t) => t);
  const b = buildPart(parts, 0, pl, k, L, all, EXPORT_DEF, MF);
  assert.ok(!b.mods.some(m => m.name === 'grain edge'));
  assert.ok(!b.recessed);
});

test('fuzzy skin "none": no edge modifier, no recess; with finish "none" too, no modifiers at all', async () => {
  const MF = await loadManifold(), parts = [named('slab', box([0,0,0], [80,40,6]))]; analyse(parts);
  const pl = pack(parts, k, L)[0];
  const b = buildPart(parts, 0, pl, k, L, [], {...EXPORT_DEF, faces: 'none'}, MF);
  assert.deepEqual(b.mods.map(m => m.name), ['grain top', 'grain']);
  assert.ok(!b.recessed);
  assert.deepEqual(buildPart(parts, 0, pl, k, L, [], {...EXPORT_DEF, faces: 'none', finish: 'none'}, MF).mods, []);
  assert.equal(fuzzFaces(parts, [pl], {}, [{faces: 'none'}])[0].length, 0);
});

test('merge: no band on a top face is narrower than MERGE; off, the thin ones stay', async () => {
  const MF = await loadManifold(), {CrossSection} = MF, parts = kumiko(); analyse(parts);
  const i = 5, place = pack(parts, k, L);   // the bottom panel: one wide top face crossed by many bands
  // the top skin's footprint just under the top face, and how much of it a MERGE-wide opening would remove
  const thin = merge => { const b = buildPart(parts, i, place[i], k, L, [], {...EXPORT_DEF, merge}, MF), m = b.mods.find(x => x.name === 'grain top');
    assert.ok(closed(m), 'the top skin is closed');
    let zt = -Infinity; for (let j = 2; j < m.v.length; j += 3) zt = Math.max(zt, m.v[j]);
    const me = new MF.Mesh({numProp: 3, vertProperties: m.v, triVerts: m.f}); me.merge();
    const M = new MF.Manifold(me), cs = M.slice(zt - .5), e = cs.offset(-MERGE/2*.95, 'Round'), o = e.offset(MERGE/2*.95, 'Round');
    const lost = cs.area() - o.area(), all = cs.area(); for (const x of [M, cs, e, o]) x.delete();
    return {lost, all}; };
  const on = thin(true), off = thin(false);
  console.log('merge', {on, off});
  assert.ok(on.lost < .01*on.all, `merged: ${on.lost.toFixed(1)} of ${on.all.toFixed(0)} mm² in thin bands`);
  assert.ok(off.lost > 4*on.lost + 1, `not merged: ${off.lost.toFixed(1)} mm² in thin bands`);
});

test('kumiko box: a PrusaSlicer 3 project with the settings on each volume', async () => {
  const parts = kumiko(); analyse(parts);
  const place = pack(parts, k, L), t0 = performance.now();
  const {files, notes} = await exportProject(parts, place, k, PDEF, {}, parts.map((_, i) => ({...EXPORT_DEF, finish: i === 4 ? 'none' : 'hilbert'})));
  const j = JSON.parse(new TextDecoder().decode(files['Metadata/PrusaSlicer3_project.json']));
  console.log('kumiko export', {s: ((performance.now() - t0)/1000).toFixed(1), MB: (files['3D/3dmodel.model'].length/1e6).toFixed(0)});
  assert.deepEqual(notes, []);
  assert.deepEqual(j.config_containers, []);
  assert.equal(j.objects.length, 6);
  for (const o of j.objects) {
    assert.equal(o.object_settings.fill_angle, 45);
    assert.equal(o.volumes[0].type, 'ModelPart');
    const edge = o.volumes.find(v => v.volume_settings.fuzzy_skin);
    assert.ok(edge, 'every kumiko part has free sides');
    const lid = o === j.objects[4];   // the lid has no top finish: fuzz only, and no grain skins
    assert.deepEqual(edge.volume_settings, {...(lid ? {} : {fill_angle: 135, top_fill_pattern: 'hilbertcurve'}), fuzzy_skin: 'external', fuzzy_skin_thickness: .22, fuzzy_skin_point_dist: .8});
    if (lid) assert.equal(o.volumes.length, 2);
  }
});

test('kumiko box: an OrcaSlicer project, the same volumes with Orca\'s setting names', async () => {
  const parts = kumiko(); analyse(parts);
  const place = pack(parts, k, L);
  const {files} = await exportProject(parts, place, k, PDEF, {}, parts.map((_, i) => ({...EXPORT_DEF, finish: i === 4 ? 'none' : 'hilbert'})), null, 'orca');
  const cfg = new TextDecoder().decode(files['Metadata/model_settings.config']);
  assert.equal(files['Metadata/project_settings.config'], undefined, 'no presets: the slicer keeps the user\'s');
  const objs = cfg.split('<object id=').slice(1);
  assert.equal(objs.length, 6);
  for (const [n, o] of objs.entries()) {
    assert.ok(files[`3D/Objects/object_${n + 1}.model`], 'each object\'s meshes in their own file');
    assert.match(o, /key="solid_infill_direction" value="45"/);
    assert.match(o, /key="ironing_type" value="no ironing"/);
    assert.equal((o.match(/subtype="normal_part"/g) || []).length, 1);
    const edge = o.split('<part ').find(p => p.includes('key="fuzzy_skin"'));
    assert.ok(edge, 'every kumiko part has free sides');
    assert.match(edge, /key="fuzzy_skin" value="external"/);
    assert.match(edge, /key="fuzzy_skin_point_distance" value="0.8"/);
    assert.equal(edge.includes('top_surface_pattern'), n !== 4, 'the lid has no top finish');
    assert.ok(!/fill_angle|top_fill_pattern|fuzzy_skin_point_dist"/.test(o), 'no PrusaSlicer names left');
  }
});

test('fuzz faces: outside edges skip walls that face another wall of the part (a slot)', async () => {
  // a 60×30×6 block with a 20×6 slot through it, as one closed mesh: the block minus the slot
  const MF = await loadManifold(), {Manifold} = MF;
  const m = Manifold.cube([60, 30, 6]).subtract(Manifold.cube([20, 6, 10]).translate([20, 12, -2])), g = m.getMesh(); m.delete();
  const parts = [named('slotted', {v: g.vertProperties.slice(), f: g.triVerts.slice()})]; analyse(parts);
  const place = [{Q: [1,0,0, 0,1,0, 0,0,1], t: [0, 0, 0]}];   // as modelled: z up
  const v = contactMeshes(parts)[0].v;   // the fuzz triangles index the preview's refined mesh
  const sides = f => { let inner = 0, outer = 0;   // classify by where each fuzzy triangle sits
    for (let t = 0; t < f.length; t += 3) { const c = [0,1].map(k => (v[3*f[t]+k] + v[3*f[t+1]+k] + v[3*f[t+2]+k])/3);
      (c[0] > 19.9 && c[0] < 40.1 && c[1] > 11.9 && c[1] < 18.1) ? inner++ : outer++; } return {inner, outer}; };
  const [out] = fuzzFaces(parts, place, {}, [{faces: 'outside'}]), [all] = fuzzFaces(parts, place, {}, [{faces: 'all'}]);
  const a = sides(out), b = sides(all);
  assert.ok(a.outer > 0 && a.inner === 0, `outside: ${JSON.stringify(a)}`);
  assert.ok(b.inner > 0, `all: ${JSON.stringify(b)}`);
});

test('no fuzzy fringe along a joint: triangles that straddle the edge of a contact area are joints', () => {
  // a tenon-like block through a slab: the slab's hole walls touch the block (0.2 mm clearance, as in the kumiko box)
  const parts = [named('slab', box([0,0,0], [40,40,4])), named('pin', box([10,10,4.2], [30,30,14]))]; analyse(parts);
  const place = parts.map(p => ({Q: [1,0,0, 0,1,0, 0,0,1], t: [0, 0, 0]}));
  const {v} = contactMeshes(parts)[1], [, f] = fuzzFaces(parts, place, {}, [{faces: 'all'}, {faces: 'all'}]);
  // fuzzy area on the pin whose middle is within the contact distance (0.4 mm) of the slab's top (z = 4)
  let near = 0;
  for (let t = 0; t < f.length; t += 3) { const z = (v[3*f[t]+2] + v[3*f[t+1]+2] + v[3*f[t+2]+2])/3; if (z < 4.38) {
    const a = [0,1,2].map(k => v[3*f[t+1]+k] - v[3*f[t]+k]), b = [0,1,2].map(k => v[3*f[t+2]+k] - v[3*f[t]+k]);
    near += Math.hypot(a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])/2; } }
  assert.ok(near < 1, `fuzzy area inside the joint: ${near.toFixed(2)} mm²`);
});
