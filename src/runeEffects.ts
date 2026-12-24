// Order of counters from client 16.24 perk end-of-game fields. These are
// plain labels, never client markup. Unknown counters are not interpreted.
const counters: Record<number, string[]> = {
  8005: ['总伤害', '额外伤害'],
  8008: ['', '伤害'],
  8021: ['治疗量'],
  8010: ['治疗量'],
  9101: ['治疗量'],
  9111: ['回复生命值', '额外金币'],
  8009: ['回复资源'],
  8014: ['额外伤害'],
  8017: ['额外伤害'],
  8299: ['额外效果'],
  8112: ['伤害'],
  8128: ['伤害', '灵魂'],
  9923: ['加速攻击次数', '伤害'],
  8126: ['伤害'],
  8139: ['治疗量'],
  8143: ['额外伤害'],
  8137: ['探测守卫'],
  8140: ['纪念品'],
  8141: ['深入守卫'],
  8135: ['金币', '层数'],
  8105: ['额外移速', '层数'],
  8106: ['层数', '终极技能急速'],
  8214: ['伤害', '护盾吸收'],
  8229: ['伤害'],
  8230: ['激活次数'],
  8992: ['灼烧伤害'],
  8224: ['减少冷却（秒）', '终极技能额外效果'],
  8226: ['额外法力', '回复法力'],
  8275: ['激活次数'],
  8210: ['返还冷却（秒）'],
  8234: ['额外移动距离'],
  8237: ['额外伤害'],
  8236: ['额外攻击力或法强'],
  8351: ['减速时长（秒）', '减免伤害'],
  8360: ['换技能次数'],
  8369: ['伤害', '金币'],
  8306: ['闪现次数'],
  8321: ['金币'],
  8313: ['物品数'],
  8352: ['', '即时回复生命值'],
  8345: ['饼干', '', '治疗量'],
  8410: ['加速时长'],
  8316: ['属性加成一', '属性加成二'],
  8437: ['伤害', '治疗量'],
  8439: ['伤害', '减免伤害'],
  8465: ['护盾值'],
  8446: ['额外伤害'],
  8463: ['友军治疗量'],
  8401: ['伤害'],
  8429: ['生效占比（%）', '护甲', '魔抗'],
  8444: ['治疗量'],
  8473: ['格挡伤害'],
  8451: ['额外生命值'],
  8453: ['额外治疗', '额外护盾'],
  8242: ['双抗生效（秒）'],
}
export function runeEffects(id: number, values: (number | null)[]) {
  const [first, second, third] = values
  if ([9104, 9105, 9103, 8232, 8233, 8304].includes(id)) {
    if (first == null || second == null) return []
    const seconds =
      id === 8304
        ? third != null && second < 6 && third < 10
          ? second * 10 + third
          : null
        : second
    if (seconds == null || seconds > 59) return []
    const label =
      id === 8304
        ? '获得鞋子'
        : id === 8232 || id === 8233
          ? '生效时长'
          : '叠满时间'
    if (!first && !seconds && label === '叠满时间') return []
    return [label + ' ' + first + ':' + String(seconds).padStart(2, '0')]
  }
  return (counters[id] ?? []).flatMap((label, index) =>
    label && values[index] != null
      ? [label + ' ' + values[index]!.toLocaleString('zh-CN')]
      : [],
  )
}
