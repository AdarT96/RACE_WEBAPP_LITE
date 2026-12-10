import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../frontend/js/event-setup-page.js', import.meta.url), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

test('staff search preserves hidden selections and edited assignments when saving', () => {
  const makeRow = (uid, search, checked, team) => ({
    dataset:{uid, search}, hidden:false, classList:{toggle(){}},
    fields:{selected:{checked}, role:{value:'evaluator'}, team:{value:team}},
    querySelector(selector) { return this.fields[selector.match(/"(\w+)"/)[1]]; }
  });
  const rows = [makeRow('a','חן לוי chen@example.com',true,'04'), makeRow('b','אסף כהן asaf@example.com',true,'02')];
  const nodes = {'staff-search':{value:' חֵן  לוי '}, 'staff-count':{}, 'staff-search-empty':{}};
  const context = vm.createContext({
    document:{getElementById:id=>nodes[id], querySelectorAll:()=>rows},
    users:[{uid:'a',name:'חן לוי'},{uid:'b',name:'אסף כהן'}], roleNeedsTeam:()=>true
  });
  vm.runInContext(section('function staffSearchText(', 'function renderStaff('), context);
  vm.runInContext(section('function selectedStaffFromDom()', 'async function selectEvent('), context);
  context.filterStaff();
  assert.deepEqual(rows.map(row=>row.hidden),[false,true]);
  assert.match(nodes['staff-count'].textContent, /1 מתוך 2.*2 נבחרו/);
  assert.deepEqual(JSON.parse(JSON.stringify(context.selectedStaffFromDom())).map(member=>[member.uid,member.team]), [['a','04'],['b','02']]);
  nodes['staff-search'].value='ASAF@'; context.filterStaff();
  assert.deepEqual(rows.map(row=>row.hidden),[true,false]);
  nodes['staff-search'].value='אין התאמה'; context.filterStaff();
  assert.equal(nodes['staff-search-empty'].hidden,false);
  nodes['staff-search'].value=''; context.filterStaff();
  assert.deepEqual(rows.map(row=>row.hidden),[false,false]);
  assert.equal(nodes['staff-search-empty'].hidden,true);
});
