import { jump, node, notice, panel } from './widgets.js';
import { showField } from './field.js';

const modules = {
  '/calendar': () => import('./calendar.js'),
  '/coordination': () => import('./coordination.js'),
  '/town': () => import('./town.js'),
  '/audit': () => import('./audit.js'),
  '/case': () => import('./case-view.js'),
  '/review': () => import('./review.js'),
  '/period': () => import('./review.js'),
  '/recheck': () => import('./review.js'),
};
const locationPath = location.pathname;
const scoped = /^\/field\/([AB]1)$/.exec(locationPath);
const main = document.querySelector('main');
const header = document.querySelector('#bar');
const life = new AbortController();
window.addEventListener('pagehide', () => life.abort(), { once:true });
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
header.replaceChildren(jump('田渠管护','/'), ...(scoped ? [] : [node('nav', { 'aria-label':'工作入口' },
  jump('镇级月排','/town'),jump('时段复查','/review'),jump('市级抽查','/audit'))]));

async function start() {
  if (scoped) return showField(main,scoped[1],life.signal);
  if (modules[locationPath]) {
    const mod = await modules[locationPath]();
    return mod.show(main,life.signal);
  }
  main.replaceChildren(node('h1',{},'田渠管护核验台'),
    panel(node('h2',{},'村级日巡'),node('div',{ class:'actions' },
      jump('东埂巡查岗','/field/A1'),jump('西渠巡查岗','/field/B1'))),
    panel(node('h2',{},'核验和协作'),node('div',{ class:'actions' },
      jump('月排与维修派工','/town'),jump('时段恢复核查','/review'),jump('抽查和证据','/audit'))));
}
start().catch(error => {
  if (!life.signal.aborted) main.replaceChildren(notice(error.message,true),jump('返回工作入口','/'));
});
