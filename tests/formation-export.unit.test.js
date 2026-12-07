import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createAppsScriptEnv, tabRows } from './helpers/apps-script-mock.js';
import { ensureBatched, EVENT } from './helpers/sheets-sync-scenarios.js';

const newEnv = () => createAppsScriptEnv({source:readFileSync(new URL('../scripts/Code.gs', import.meta.url),'utf8')});
const row = (extra = {}) => ({...EVENT, id:'101', team:'01', station:'18',
  formation_config_schema_version:1, formation_type_id:'oketz_girls', formation_type_revision:1,
  station_type:'combined', station_name:'משולבת', measure:'reps', measure_label:'מספר הקפות', params:[],
  reps_list:[3], rep_durations_list:[[1000,2000,3000]], scores:{}, comments:'תצפית אישית',
  evaluator_uid:'u1', evaluator_name:'דנה', evaluator_team:'01', ...extra});

test('new typed station exports individual counts and notes without inventing scores, retries deduplicate', () => {
  const env = newEnv(), rows = [row(), row({id:'102', reps_list:[5]})];
  ensureBatched(env, rows);
  for (let i=0; i<2; i++) {
    const response = env.call({type:'sync_batch', rows});
    assert.equal(response.success, true);
    assert.equal(response.written, 2);
  }
  const values = tabRows(env.findSpreadsheetByName('צוות 1'), 'משולבת');
  assert.equal(values.length, 3);
  assert.deepEqual(values.slice(1).map(r => [r[2],r[4]]), [[101,3],[102,5]]);
  assert.deepEqual(values[1].slice(5,9), ['','','','']);
  assert.equal(values[1][10], 'תצפית אישית');
});

test('typed existing station with explicitly empty rubric never restores legacy defaults', () => {
  const env=newEnv(), payload=row({station_type:'sprints',station_name:'ספרינטים',measure:'place',station:'01',places:[1]});
  ensureBatched(env,[payload]);
  assert.equal(env.call(payload).success,true);
  const values=tabRows(env.findSpreadsheetByName('צוות 1'),'ספרינטים');
  assert.deepEqual(values[1].slice(5,9),['','','','']);
});

test('invalid typed row rejects the entire batch before either workbook changes', () => {
  for (const invalid of [{formation_config_schema_version:2},{formation_type_id:'unknown'},
    {formation_type_revision:0},{params:['a','b','c']},{params:['a','a']},{measure:'unknown'}]) {
    const env=newEnv(), valid=row();
    ensureBatched(env,[valid]);
    const before=JSON.stringify(env.snapshotAll());
    assert.equal(env.call({type:'sync_batch',rows:[valid,row(invalid)]}).success,false);
    assert.equal(JSON.stringify(env.snapshotAll()),before);
  }
});

test('typed export checks capability without adding checks to legacy rows and can retry after deployment', async () => {
  const source=readFileSync(new URL('../frontend/app.html',import.meta.url),'utf8');
  const from=source.indexOf('  async function requireFormationExportSupport(');
  const to=source.indexOf('\n  async function ensureFilesBatched(',from);
  let checks=0, supported=false;
  const context=vm.createContext({sheetsFeaturesPromise:{},sheetsFeatures:async()=>{checks++;return supported?['formation_catalog_v1']:[];}});
  vm.runInContext(source.slice(from,to),context);
  await context.requireFormationExportSupport([{station_type:'sprints'}]);
  assert.equal(checks,0);
  await assert.rejects(context.requireFormationExportSupport([row()]));
  assert.equal(context.sheetsFeaturesPromise,null);
  supported=true;
  await context.requireFormationExportSupport([row()]);
  assert.equal(checks,2);
});
