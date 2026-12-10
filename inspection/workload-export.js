function row(values) {
  return values.map(value => '"' + String(value ?? '').replaceAll('"','""') + '"').join(',');
}
export function exportCalendar(data) {
  const lines = [
    row(['村别',data.village,'当班岗位',data.actor,'台账',data.version,'现场日',data.through]),
    row(['设施','编号','应巡','已巡','待补','受限观察','异常观察','实际登记次数']),
  ];
  for (const facility of data.rows) {
    const { expected,visited,late,restricted,flagged,reports } = facility.totals;
    lines.push(row([facility.name,facility.reach,expected,visited,late,restricted,flagged,reports]));
  }
  lines.push(row(['全村','',data.totals.expected,data.totals.visited,data.totals.late,data.totals.restricted,
    data.totals.flagged,data.totals.reports]));
  lines.push('');
  lines.push(row(['设施','现场日','当时结论','记录序号','现场读数']));
  for (const facility of data.rows) {
    for (const cell of facility.cells) {
      if (!cell.elapsed) continue;
      const labels = { clear:'通水正常',flagged:'有异常',restricted:'受限',due:'待补' };
      lines.push(row([facility.name,cell.day,labels[cell.result],cell.version,cell.water]));
    }
  }
  return '\ufeff' + lines.join('\r\n') + '\r\n';
}
