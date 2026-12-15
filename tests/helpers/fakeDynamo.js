'use strict';

// DynamoDB en mémoire pour les tests de flux (1.5.0) : Get, Put, Query, Scan,
// Update (SET / REMOVE, if_not_exists) et Delete, avec les conditions
// utilisées dans le code (attribute_exists, attribute_not_exists, =, <>,
// AND / OR). Branché sur aws-sdk-client-mock.

const KEYS = {
  discipline_users: ['userId'],
  discipline_profils: ['userId', 'profilId'],
  discipline_tasks: ['userId', 'taskId'],
  discipline_signaux_soir: ['userId', 'date'],
  discipline_task_suggestions: ['userId', 'suggestionId'],
  discipline_clarifications: ['userId', 'clarificationId'],
  discipline_cercle_events: ['cercle', 'eventId'],
};

const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function createFakeDynamo() {
  const tables = {};
  const table = name => (tables[name] ||= new Map());
  const keyOf = (name, obj) => KEYS[name].map(k => obj[k]).join('§');

  function resolve(token, names = {}, values = {}) {
    token = token.trim();
    if (token.startsWith(':')) return { value: values[token] };
    return { path: token.split('.').map(p => (p.startsWith('#') ? names[p] : p)) };
  }
  const getPath = (item, path) => path.reduce((o, k) => (o == null ? undefined : o[k]), item);

  function cond(expr, item, names, values) {
    if (!expr) return true;
    return expr.split(/\s+OR\s+/).some(orPart => orPart.split(/\s+AND\s+/).every(atom => {
      atom = atom.trim();
      if (atom.startsWith('(') && atom.endsWith(')')) atom = atom.slice(1, -1).trim();
      let m;
      if ((m = atom.match(/^attribute_exists\((.+)\)$/)))     return item != null && getPath(item, resolve(m[1], names).path) !== undefined;
      if ((m = atom.match(/^attribute_not_exists\((.+)\)$/))) return item == null || getPath(item, resolve(m[1], names).path) === undefined;
      if ((m = atom.match(/^(.+?)\s*(=|<>|<|>=)\s*(.+)$/))) {
        const left = getPath(item || {}, resolve(m[1], names).path);
        const right = resolve(m[3], names, values).value;
        const eq = JSON.stringify(left) === JSON.stringify(right);
        return m[2] === '=' ? eq : m[2] === '<>' ? !eq : m[2] === '<' ? left < right : left >= right;
      }
      throw new Error(`Condition non gérée : ${atom}`);
    }));
  }

  function fail() {
    const e = new Error('The conditional request failed');
    e.name = 'ConditionalCheckFailedException';
    throw e;
  }

  function update(input) {
    const t = table(input.TableName);
    const k = keyOf(input.TableName, input.Key);
    const existing = t.get(k);
    if (!cond(input.ConditionExpression, existing, input.ExpressionAttributeNames, input.ExpressionAttributeValues)) fail();
    const item = clone(existing) || { ...input.Key };
    const names = input.ExpressionAttributeNames || {};
    const values = input.ExpressionAttributeValues || {};
    const expr = input.UpdateExpression;
    const setMatch = expr.match(/SET\s+(.+?)(?=\s+REMOVE\s+|$)/s);
    const removeMatch = expr.match(/REMOVE\s+(.+?)(?=\s+SET\s+|$)/s);
    if (setMatch) {
      for (const assign of setMatch[1].split(/,(?![^(]*\))/)) {
        const [lhs, rhs] = assign.split('=').map(s => s.trim());
        const path = resolve(lhs, names).path;
        let value;
        const ine = rhs.match(/^if_not_exists\((.+?),\s*(.+)\)$/);
        if (ine) {
          const cur = getPath(item, resolve(ine[1], names).path);
          value = cur !== undefined ? cur : resolve(ine[2], names, values).value;
        } else {
          value = resolve(rhs, names, values).value;
        }
        let o = item;
        for (const p of path.slice(0, -1)) o = (o[p] ||= {});
        o[path.at(-1)] = clone(value);
      }
    }
    if (removeMatch) {
      for (const attr of removeMatch[1].split(',')) {
        const path = resolve(attr, names).path;
        let o = item;
        for (const p of path.slice(0, -1)) o = o?.[p];
        if (o) delete o[path.at(-1)];
      }
    }
    t.set(k, item);
    return { Attributes: clone(item) };
  }

  function query(input) {
    const values = input.ExpressionAttributeValues || {};
    const uid = Object.entries(values).find(([k]) => input.KeyConditionExpression.includes(`userId = ${k}`))?.[1];
    let items = [...table(input.TableName).values()].filter(i => i.userId === uid);
    const between = input.KeyConditionExpression.match(/BETWEEN\s+(:\w+)\s+AND\s+(:\w+)/);
    if (between) {
      const sk = KEYS[input.TableName][1];
      items = items.filter(i => i[sk] >= values[between[1]] && i[sk] <= values[between[2]]);
    }
    if (input.FilterExpression) items = items.filter(i => cond(input.FilterExpression, i, input.ExpressionAttributeNames, values));
    return { Items: clone(items) };
  }

  function install(mock, lib) {
    // Comme le vrai client : toujours une promesse (une exception devient un rejet).
    const on = (Cmd, fn) => mock.on(Cmd).callsFake(async input => fn(input));
    on(lib.GetCommand, i => ({ Item: clone(table(i.TableName).get(keyOf(i.TableName, i.Key))) }));
    on(lib.PutCommand, i => {
      const k = keyOf(i.TableName, i.Item);
      if (!cond(i.ConditionExpression, table(i.TableName).get(k), i.ExpressionAttributeNames, i.ExpressionAttributeValues)) fail();
      table(i.TableName).set(k, clone(i.Item));
      return {};
    });
    on(lib.UpdateCommand, update);
    on(lib.QueryCommand, query);
    on(lib.ScanCommand, i => {
      let items = [...table(i.TableName).values()];
      if (i.FilterExpression) items = items.filter(x => cond(i.FilterExpression, x, i.ExpressionAttributeNames, i.ExpressionAttributeValues));
      return { Items: clone(items) };
    });
    on(lib.DeleteCommand, i => {
      const k = keyOf(i.TableName, i.Key);
      if (!cond(i.ConditionExpression, table(i.TableName).get(k), i.ExpressionAttributeNames, i.ExpressionAttributeValues)) fail();
      table(i.TableName).delete(k);
      return {};
    });
  }

  return {
    install,
    put: (name, item) => table(name).set(keyOf(name, item), clone(item)),
    get: (name, key) => clone(table(name).get(keyOf(name, key))),
    all: name => clone([...table(name).values()]),
  };
}

module.exports = { createFakeDynamo };
