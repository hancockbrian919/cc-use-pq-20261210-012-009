function rank(reaches) {
  const index = new Map(reaches.map(row => [row.id,row]));
  function depth(row) {
    let step = row;
    let level = 0;
    while (step.upstream && index.has(step.upstream)) {
      step = index.get(step.upstream);
      level++;
    }
    return level;
  }
  return reaches.map(row => ({ ...row,level:depth(row) }));
}
function nodes(reaches,width,height) {
  const villages = [...new Set(reaches.map(row => row.village))];
  const layout = rank(reaches);
  const maxLevel = Math.max(...layout.map(row => row.level),1);
  const column = (width-200)/(maxLevel+1);
  const band = height/villages.length;
  const groups = new Map();
  return layout.map(row => {
    const lane = villages.indexOf(row.village);
    const key = lane + '/' + row.level;
    const slot = groups.get(key) ?? 0;
    groups.set(key,slot+1);
    return { ...row,x:38+row.level*column,y:43+lane*band+slot*46 };
  });
}
function links(ctx, spots) {
  const lookup = new Map(spots.map(row => [row.id,row]));
  for (const row of spots) {
    if (!row.upstream || !lookup.has(row.upstream)) continue;
    const prior = lookup.get(row.upstream);
    ctx.strokeStyle = row.blockers.length ? '#ab6429' : '#6e9b92';
    ctx.lineWidth = row.blockers.length ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(prior.x+136,prior.y);
    ctx.lineTo(row.x,row.y);
    ctx.stroke();
  }
}
function labels(ctx,spots) {
  ctx.font = '14px sans-serif';
  ctx.textBaseline = 'middle';
  for (const row of spots) {
    ctx.fillStyle = row.blockers.length ? '#f7dec0' : '#dbece1';
    ctx.fillRect(row.x,row.y-14,136,28);
    ctx.fillStyle = '#2a4237';
    ctx.fillText(row.name,row.x+8,row.y);
  }
}
export function network(canvas,reaches,choice) {
  const ctx = canvas.getContext('2d');
  const { width,height } = canvas;
  const filtered = reaches.filter(row => !choice || row.village === choice);
  ctx.fillStyle = '#f6f8f1';
  ctx.fillRect(0,0,width,height);
  const spots = nodes(filtered,width,height);
  links(ctx,spots);
  labels(ctx,spots);
}
