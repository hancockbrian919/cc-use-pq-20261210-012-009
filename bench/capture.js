function install() {
  window.visitMetrics = { shift:[],long:[] };
  performance.setResourceTimingBufferSize(1500);
  for (const type of ['layout-shift','longtask']) {
    new PerformanceObserver(batch => {
      for (const row of batch.getEntries()) {
        if (type === 'longtask') window.visitMetrics.long.push({ at:row.startTime,duration:row.duration });
        else if (!row.hadRecentInput) window.visitMetrics.shift.push({ at:row.startTime,value:row.value });
      }
    }).observe({ type,buffered:true });
  }
}

export function layout(rows) {
  let max = 0;
  let total = 0;
  let start = -Infinity;
  let last = -Infinity;
  for (const row of rows.toSorted((a,b) => a.at-b.at)) {
    if (row.at-start > 5000 || row.at-last > 1000) {
      start = row.at;
      total = 0;
    }
    total += row.value;
    max = Math.max(max,total);
    last = row.at;
  }
  return Number(max.toFixed(6));
}

function transfer(values) {
  return { body:values.reduce((sum,row) => sum+row.body,0),
    wire:values.reduce((sum,row) => sum+row.transfer,0), values };
}
export function groups(resources) {
  return {
    script:transfer(resources.filter(row => row.path.startsWith('/chunks/'))),
    api:transfer(resources.filter(row => row.path.startsWith('/api/'))),
    other:transfer(resources.filter(row => !/^\/(?:api|chunks)\//.test(row.path))),
  };
}

export async function windowOf(browser, small) {
  const session = await browser.newContext({ viewport:small ? { width:390,height:844 } : { width:1330,height:900 },
    isMobile:small, hasTouch:small, deviceScaleFactor:1, acceptDownloads:true });
  await session.addInitScript(install);
  const page = await session.newPage();
  page.setDefaultTimeout(9000);
  const cdp = await session.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.clearBrowserCache');
  await cdp.send('Performance.enable');
  if (small) {
    await cdp.send('Network.emulateNetworkConditions',{ offline:false,latency:65,
      downloadThroughput:425000,uploadThroughput:155000 });
    await cdp.send('Emulation.setCPUThrottlingRate',{ rate:3 });
  }
  await page.coverage.startJSCoverage({ resetOnNavigation:false });
  const errors = [];
  const phases = [];
  page.on('pageerror',error => errors.push(error.message));
  async function phase(name,step,navigation = false) {
    const from = navigation ? 0 : await page.evaluate(() => {
      performance.clearResourceTimings();
      return performance.now();
    });
    let result;
    try { result = await step(); }
    catch (error) {
      const visible = await page.locator('main').innerText().catch(() => '');
      throw new Error(name + '\n' + page.url() + '\n' + visible.slice(0,2800),{ cause:error });
    }
    const data = await page.evaluate(async mark => {
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      return {
        ms:Math.round(performance.now()-mark), overflow:document.documentElement.scrollWidth > innerWidth,
        shift:window.visitMetrics.shift.filter(row => row.at >= mark),
        long:window.visitMetrics.long.filter(row => row.at >= mark),
        resources:performance.getEntriesByType('resource').map(row => ({
          path:new URL(row.name).pathname, body:row.encodedBodySize, transfer:row.transferSize,
          start:Math.round(row.startTime), end:Math.round(row.responseEnd),
        })),
      };
    },from);
    phases.push({ name,ms:data.ms,overflow:data.overflow,cls:layout(data.shift),
      long:data.long.map(row => Math.round(row.duration)),...groups(data.resources) });
    return result;
  }
  async function report() {
    const profile = await page.coverage.stopJSCoverage();
    const runtime = await cdp.send('Performance.getMetrics');
    return { errors,phases,
      coverage:profile.filter(row => row.url.includes('/chunks/')).map(row => ({
        path:new URL(row.url).pathname, functions:row.functions.length,
        used:row.functions.filter(fn => fn.ranges[0]?.count > 0).length,
      })),
      runtime:runtime.metrics.filter(row => /^(ScriptDuration|TaskDuration|LayoutDuration|JSHeapUsedSize)$/.test(row.name)),
    };
  }
  return { page,phase,report,offline:state => session.setOffline(state),close:() => session.close() };
}
