export const holders = {
  A1: { village: '东埂', name: '梁值勤' },
  B1: { village: '西渠', name: '黎值勤' },
  T1: { village: null, name: '镇管护岗' },
  C1: { village: null, name: '市抽查岗' },
};

export const reaches = [
  { id: 'D01', name: '东埂主闸', village: '东埂', kind: '闸门', upstream: null, high: true },
  { id: 'D02', name: '北田斗渠', village: '东埂', kind: '斗渠', upstream: 'D01', high: true },
  { id: 'D03', name: '新圩引水口', village: '东埂', kind: '引水口', upstream: 'D02', high: false },
  { id: 'D04', name: '南侧浅渠', village: '东埂', kind: '斗渠', upstream: 'D01', high: false },
  { id: 'X01', name: '西渠进口', village: '西渠', kind: '引水口', upstream: null, high: true },
  { id: 'X02', name: '西渠末端闸', village: '西渠', kind: '闸门', upstream: 'X01', high: false },
  { id: 'X03', name: '稻田补水渠', village: '西渠', kind: '斗渠', upstream: 'X02', high: false },
  { id: 'X04', name: '横坡分水闸', village: '西渠', kind: '闸门', upstream: 'X01', high: true },
];

export const indexed = Object.fromEntries(reaches.map(row => [row.id, row]));
export const issues = {
  silt: { label: '淤堵', interrupts: true, needs: '疏通后水深记录' },
  gate: { label: '闸门故障', interrupts: true, needs: '启闭行程记录' },
  erosion: { label: '护坡破损', interrupts: false, needs: '修补验收记录' },
};
export const verdicts = {
  new: '待派工', assigned: '维修中', test: '待独立复验', closed: '已恢复',
};
export const clocks = {
  daily: { name: '村级日巡', interval: 1 },
  monthly: { name: '镇级月排', interval: 30 },
};
export const journalLabels = {
  observe: '登记巡查', assign: '安排维修', repair: '提交实修', verify: '现场复验', sample: '冻结抽查', check:'登记抽查核验', end:'抽查结案', review:'登记时段结论',
};

export function chain(id) {
  const parents = [];
  while (indexed[id]?.upstream) {
    id = indexed[id].upstream;
    parents.push(id);
  }
  return parents;
}
