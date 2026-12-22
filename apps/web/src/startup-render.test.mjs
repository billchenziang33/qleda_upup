import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const source = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const file = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const app = file.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'App');
const personal = app.body.statements.findIndex(n => ts.isVariableStatement(n) && n.getText(file).startsWith('const personalWorkspaceRoute ='));
const student = app.body.statements.findIndex(n => ts.isIfStatement(n) && n.expression.getText(file) === 'portalMode === "student"');
const branches = app.body.statements.slice(personal, student).map(n => n.getText(file)).join('\n');
const componentSource = `function Startup({ dashboard, portalMode, owner }) {
 const getPersonalWorkspaceRoute = () => owner ? { owner } : null;
 const setPortalMode = () => {};
 const apiLoadProgress = { failed: false, label: 'loading', detail: '', percent: 12, attempt: 0, totalAttempts: 5 };
 const error = '';
 const correctionTaskId = null;
 ${branches}
 return <div data-testid="ready" />;
}`;
const js = ts.transpileModule(componentSource, { compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS } }).outputText;
const Startup = new Function('React', 'LandingPortal', 'PersonalWorkspacePage', 'Loader2', `${js}; return Startup;`)(
 React,
 () => React.createElement('div', { 'data-testid': 'landing' }),
 () => React.createElement('div', { 'data-testid': 'personal' }),
 () => React.createElement('span')
);
const render = props => renderToStaticMarkup(React.createElement(Startup, props));

test('home renders while dashboard request is pending or failed', () => {
 assert.match(render({ dashboard: null, portalMode: 'landing' }), /data-testid="landing"/);
});
test('teacher and student still wait for real dashboard data', () => {
 for (const portalMode of ['teacher', 'student']) {
  assert.match(render({ dashboard: null, portalMode }), /api-loading-panel/);
 }
});
test('personal entry stays independent; loaded home is identical', () => {
 assert.match(render({ dashboard: null, portalMode: 'landing', owner: { id: 'bill', name: 'Bill' } }), /data-testid="personal"/);
 assert.match(render({ dashboard: { tasks: [] }, portalMode: 'landing' }), /data-testid="landing"/);
 assert.match(render({ dashboard: { tasks: [] }, portalMode: 'teacher' }), /data-testid="ready"/);
});
