import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect, restart, SLUG } from '../agent_studio/ingress/setup/setup.mjs';

const prefix = '/api/hassio_ingress/fixture';
const direct = 'http://192.168.1.3:9583/private_demo_endpoint_123';
function fixture() {
  const state = {
    options: { read_only: true, ha_mcp_url: '', keep: 123 },
    valid: true, posts: 0, closed: [], restart: 0, address: direct,
    source: 'https://github.com/julienld/ha-agent-studio',
  };
  const hass = {
    user: { is_admin: true },
    async callWS({ type, method, endpoint, data }) {
      if (type === 'config_entries/get') return ['tools', 'server'].map(entry_id =>
        ({ entry_id, state: 'loaded', domain: 'ha_mcp_tools', supports_options: true }));
      assert.equal(type, 'supervisor/api');
      if (endpoint === '/store') return {repositories:[{slug:'7b22c00b',source:state.source}]};
      if (method === 'get' && endpoint === '/addons/' + SLUG + '/info') {
        return {slug:SLUG, url:'https://github.com/julienld/ha-agent-studio', repository:'7b22c00b',
          ingress:true, protected:true, ingress_entry:prefix, state:'started',options:{...state.options}};
      }
      if (endpoint.endsWith('/validate')) return {valid:state.valid};
      if (endpoint.endsWith('/restart')) { state.restart++; return {}; }
      if (endpoint.endsWith('/options')) {
        state.posts++;
        state.options = data.options;
        if (state.timeout) throw new Error('network timeout');
        return {};
      }
      throw Error('unexpected');
    },
    async callApi(method, path, data) {
      if (method === 'DELETE') {
        state.closed.push(path.split('/').pop());
        if (state.abortFail) throw Error('abort failed');
        return {};
      }
      const handler = data.handler;
      const form = {type:'form',handler,flow_id:'f_' + handler,step_id:'tools_info'};
      if (handler === 'server') {
        form.step_id = 'init';
        form.description_placeholders = { connect_url: '- ' + state.address + ' (direct access)' };
      }
      return form;
    },
  };
  return {hass,state};
}

test('never changes a conflicting manual connection or exposes its path', async () => {
  const {hass,state} = fixture();
  state.options.ha_mcp_url = direct + 'different';
  await assert.rejects(inspect(hass, prefix), {message:'conflict'});
  assert.equal(state.posts,0);
  assert.deepEqual(state.closed,['f_tools','f_server']);
});
test('manual settings and another admin’s concurrent change win', async () => {
  const {hass,state} = fixture();
  const plan = await inspect(hass, prefix);
  assert(!JSON.stringify(plan).includes('private_'));
  state.options.keep++;
  await assert.rejects(plan.apply(), {message:'changed'});
  assert.equal(state.posts,0);
});
test('a timed-out save is verified once and never replayed', async () => {
  const {hass,state} = fixture();
  state.timeout = true;
  state.options.read_only = false;
  const plan = await inspect(hass, prefix);
  await plan.apply();
  await assert.rejects(plan.apply(), {message:'expired'});
  assert.equal(state.posts,1);
  assert.equal(state.restart,0);
  assert.deepEqual(state.options, {read_only:true,ha_mcp_url:direct,keep:123});
  await restart(hass,prefix);
  assert.equal(state.restart,1);
});
test('unrecognized source or frame cannot start a flow', async () => {
  const {hass,state} = fixture();
  await assert.rejects(inspect(hass, prefix + 'other'), {message:'app'});
  state.source = 'https://example.invalid';
  await assert.rejects(inspect(hass,prefix),{message:'repository'});
  assert.deepEqual(state.closed,[]);
});
test('aborts after parsing errors, fails closed on cancellation or validation failure', async () => {
  const {hass,state} = fixture();
  state.address = 'https://example.invalid';
  await assert.rejects(inspect(hass,prefix),{message:'unsupported'});
  assert.deepEqual(state.closed,['f_tools','f_server']);
  state.abortFail = true;
  await assert.rejects(inspect(hass,prefix),{message:'cleanup'});
  state.abortFail = false;
  state.address = direct;
  state.valid = false;
  await assert.rejects((await inspect(hass,prefix)).apply(),{message:'invalid'});
  assert.equal(state.posts,0);
});
