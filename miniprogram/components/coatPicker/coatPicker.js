import { catLeg } from "../../utils/coats";

// 花色宫格，每格一只猫屁股。只负责显示和上报点击，选中状态由外面决定。
Component({
  properties: {
    items: Array,    // 花色名，或 { name, active }（多选时用 active 标记）
    value: String,   // 单选时当前的花色名
    turn: Boolean,   // 选中时转过来露脸；选完就收起的弹窗不用开，看不到
  },
  observers: {
    'items, value'(items, value) {
      this.setData({
        cells: (items || []).map(item => {
          const name = item.name || item;
          return { name, leg: catLeg(name), active: !!item.active || name === value };
        }),
      });
    },
  },
  methods: {
    pick(e) {
      const { index } = e.currentTarget.dataset;
      this.triggerEvent('pick', { index, name: this.data.cells[index].name });
    },
  },
});
