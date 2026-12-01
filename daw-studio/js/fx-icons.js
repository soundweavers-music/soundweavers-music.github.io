// 效果器圖示：每個效果器一格 16×16 的線條圖，顏色吃 currentColor，跟著配色主題走
// 用途：插入槽、新增選單、混音台（compact）
const S = (body, extra = '') =>
  `<svg class="fxi" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.25"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;

// path 一律用 1.5～13.5 的內框，縮到 10px 也還看得出來
const PATHS = {
  // 等化器：三根推桿
  eq: `<path d="M4 2.5v11M8 2.5v11M12 2.5v11" stroke-opacity=".45"/>
       <path d="M2.2 6h3.6M6.2 10h3.6M10.2 4.4h3.6"/>`,
  // 壓縮器：上方曲線被壓平，下面一條基準線
  comp: `<path d="M2 12.5 6 8.6c1.6-1.5 2.5-1.9 3.2-2.1H14"/>
         <path d="M2 13.5h12" stroke-opacity=".35"/>
         <path d="M6.4 4.2h5.2" stroke-dasharray="1.5 1.6" stroke-opacity=".6"/>`,
  // 去齒音：高頻刺刺的波形被削掉
  deess: `<path d="M2 9.5c1-3 1.7-4.4 2.6-4.4.9 0 1.1 2.6 2 2.6s1-3.4 2-3.4 1.2 3 2 3c.7 0 .8-1.6 1.4-1.6.5 0 .7.9 1 1.6"/>
          <path d="M9.2 2.4l1-1M11.6 2.1l.5-1.1" stroke-opacity=".7"/>`,
  // 修音：波浪線被拉直到格線上
  tune: `<path d="M2 10.5c1.2-2.4 2-3.6 3-2.6 1 1 1.6 2.6 2.6 1.6" stroke-opacity=".5"/>
         <path d="M8.4 7.6c1.2-1.4 2.2 1.4 3.2.2.6-.7 1-.9 2.4-.9"/>
         <circle cx="8.4" cy="7.6" r="1.3"/><path d="M2 13.5h12" stroke-opacity=".3"/>`,
  // 和聲：三條平行聲部
  harm: `<path d="M2 5.5c2-1.8 4-1.8 6 0M2 9h6M2 12.5c2 1.4 4 1.4 6 0"/>
         <path d="M10 4.5c1.6-1.2 2.8-1 4 .4M10 9h4M10 13.2c1.6 1 2.8.8 4-.4" stroke-opacity=".5"/>`,
  // 移調：音符加上下箭頭
  pitch: `<path d="M6.6 12.6V5.4l4-1v6.9"/><circle cx="5" cy="12.8" r="1.7"/><circle cx="9" cy="11.4" r="1.7"/>
          <path d="M13.6 4.6l-1.2-1.6-1.2 1.6M12.4 3v5.2" stroke-opacity=".8"/>`,
  // 飽和：波形上下被削平
  sat: `<path d="M1.8 8c.8 0 1.1-4 2-4s1.2 8 2.1 8 1.2-8 2.1-8 1.2 8 2.1 8 1.1-4 2-4h.7"/>
        <path d="M1.8 3.4h12.4M1.8 12.6h12.4" stroke-dasharray="1.4 1.6" stroke-opacity=".45"/>`,
  // 立體聲寬度：左右推開
  width: `<circle cx="8" cy="8" r="1.6"/><path d="M5.6 8H1.8M10.4 8h3.8"/>
          <path d="M3.4 5.8 1.6 8l1.8 2.2M12.6 5.8 14.4 8l-1.8 2.2"/>`,
  // 殘響：從音源擴散的同心弧
  reverb: `<circle cx="3.4" cy="8" r="1.4"/>
           <path d="M6.4 4.6a5 5 0 0 1 0 6.8M9 2.8a8 8 0 0 1 0 10.4M11.6 1.6a11 11 0 0 1 0 12.8" stroke-opacity=".75"/>
           <path d="M6.4 4.6a5 5 0 0 0 0 6.8" stroke-opacity=".3"/>`,
  // 延遲：一次一次變小的回音
  delay: `<path d="M2.6 2.4v11.2"/><rect x="5" y="4.6" width="2.2" height="6.8" rx=".6"/>
          <rect x="8.8" y="6.2" width="1.8" height="3.6" rx=".6" stroke-opacity=".8"/>
          <rect x="12" y="7" width="1.6" height="2" rx=".5" stroke-opacity=".55"/>`,
  // 合唱：相位錯開的兩條波
  chorus: `<path d="M1.8 8c1.4-3.4 2.8-3.4 4.2 0s2.8 3.4 4.2 0 2.8-3.4 4.2 0"/>
            <path d="M1.8 8c1.4-3.4 2.8-3.4 4.2 0s2.8 3.4 4.2 0 2.8-3.4 4.2 0"
              transform="translate(0 3.2)" stroke-opacity=".45"/>`,
  // 失真：正弦被削成方波
  drive: `<path d="M1.6 11.4V4.6h3.6v6.8h3.6V4.6h3.6v6.8h2"/>
          <path d="M1.6 8h12.8" stroke-dasharray="1.4 1.6" stroke-opacity=".35"/>`,
  // 噪音閘：門檻線以下的音量條被切掉
  gate: `<path d="M3 12.4V6.6M5.4 12.4V5.4M12.6 12.4V6.8M14.2 12.4V8.6"/>
         <path d="M7.8 12.4v-1.4M10.2 12.4v-.9" stroke-opacity=".35"/>
         <path d="M1.6 9.6h12.8" stroke-dasharray="1.5 1.6" stroke-opacity=".8"/>`,
  // 限制器：波形撞到天花板就被削平
  limiter: `<path d="M1.6 8.4c1-2.6 2-2.6 3 0s2 .6 2.4-1.6c.3-2 1.4-2.4 2.3.2.7 1.9 1.6 2 2.5.4.5-.9 1-.9 2.6-.9"/>
            <path d="M1.6 3.2h12.8" stroke-dasharray="1.6 1.6" stroke-opacity=".85"/>
            <path d="M2.4 13.4h11.2" stroke-opacity=".3"/>`,
  // 瞬態：一根尖刺，右邊帶尾巴
  transient: `<path d="M2.4 12.6V5.2M4.8 12.6V3.2M7.2 12.6V6.4M9.6 12.6V9.2M12 12.6V10.4"/>
              <path d="M1.4 4.6l1-1.4 1 1.4M1.4 8.6l1-1.4 1 1.4" stroke-opacity=".55"/>`,
  // 鑲邊：梳狀的尖峰
  flanger: `<path d="M1.8 12.4V7.4M3.9 12.4V4.4M6 12.4V7.4M8.1 12.4V4.4M10.2 12.4V7.4M12.3 12.4V4.4"/>
            <path d="M1.8 13.2h12.4" stroke-opacity=".3"/>`,
  // 相位：幾個凹洞
  phaser: `<path d="M1.6 6.2c1.4 0 1.8 5.2 3.2 5.2S6.6 6.2 8 6.2s1.6 5.2 3 5.2 1.8-5.2 2.4-5.2"/>
           <path d="M1.6 3.4h12.8" stroke-dasharray="1.4 1.6" stroke-opacity=".4"/>`,
  // 顫音：音量上下起伏
  tremolo: `<path d="M1.6 5.4c1.6 0 1.6 6 3.2 6s1.6-6 3.2-6 1.6 6 3.2 6 1.4-2.4 2.2-2.4"/>
           <path d="M1.6 13.4h12.8" stroke-opacity=".28"/>`,
  // 自動濾波：濾波曲線被推來推去
  autofilter: `<path d="M1.8 5.2h4.4c1.4 0 1.8 8 3.4 8h4.4" stroke-opacity=".9"/>
               <path d="M1.8 9.2h6.2c1 0 1.4 4.2 2.4 4.2h4" stroke-opacity=".4"/>
               <path d="M12.6 2.2v3.4M11.4 3.6l1.2-1.4 1.2 1.4" stroke-opacity=".8"/>`,
  // 位元破壞：階梯
  bitcrush: `<path d="M1.8 11.6h2V9h2V6.4h2V3.8h2v2.6h2v2.6h2"/>
            <path d="M1.8 13.4h12.8" stroke-opacity=".28"/>`,
  // 環形調變：兩條波相乘
  ringmod: `<path d="M1.8 8c1-3 1.9-3 2.8 0s1.9 3 2.8 0 1.9-3 2.8 0 1.9 3 2.8 0"/>
            <path d="M1.8 8c1 3 1.9 3 2.8 0s1.9-3 2.8 0 1.9 3 2.8 0 1.9-3 2.8 0" stroke-opacity=".45"/>`,
  // 激勵器：高頻多出亮亮的泛音
  exciter: `<path d="M1.8 11.4c1.4-1.4 2.4-1.4 3.4 0s2.2 1.4 3.2 0 2-1.4 3 0"/>
           <path d="M10.8 8.4V4M12.4 8.4V2.6M14 8.4V5.2" stroke-opacity=".85"/>`,
  // 立體聲延遲：左右錯開的回音
  stereodelay: `<path d="M2.4 4.2v4M5 4.2v2.6M7.6 4.2v1.4"/>
              <path d="M8.4 11.8v-4M11 11.8v-2.6M13.6 11.8V10" stroke-opacity=".75"/>
              <path d="M1.6 8h12.8" stroke-opacity=".22"/>`,
  // 人聲／口播：麥克風＋底座
  voice: `<rect x="6" y="1.8" width="4" height="7" rx="2"/>
          <path d="M3.6 7.4a4.4 4.4 0 0 0 8.8 0M8 11.8v2.4M5.6 14.2h4.8"/>`,
  // 工具：推桿與箭頭
  utility: `<path d="M3.4 12.6V3.4M8 12.6V3.4M12.6 12.6V3.4"/>
           <path d="M1.8 9h3.2M6.4 6h3.2M11 10.6h3.2" stroke-opacity=".9"/>`,
  // 多頻段壓縮：三條頻段各自的衰減量（長度不同）
  mbcomp: `<path d="M1.6 4h12.8M1.6 8h12.8M1.6 12h12.8" stroke-opacity=".28"/>
           <path d="M1.6 4h4.4M1.6 8h9.2M1.6 12h6.6"/>
           <path d="M11.4 2.6v2.8M13 2.6v2.8" stroke-opacity=".7"/>`,
  // 音箱：面板上三顆旋鈕
  amp: `<rect x="1.8" y="3.2" width="12.4" height="9.6" rx="1.2"/>
        <circle cx="5" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="11" cy="8" r="1.5"/>
        <path d="M5 6.9v2.2M8 6.9v2.2M11 6.9v2.2" stroke-opacity=".55"/>`,
  // 箱體：喇叭的同心圓
  cab: `<circle cx="8" cy="8" r="6.2"/><circle cx="8" cy="8" r="3.4" stroke-opacity=".7"/>
        <circle cx="8" cy="8" r="1.1"/>`,
  // 毛躁：被削歪的方波（上下不對稱）
  fuzz: `<path d="M1.8 10.6V5.2h2.6v5.4h2.6V4.2h2.6v6.4h2.6V5.6h1.6"/>
         <path d="M1.8 13.2h12.4" stroke-opacity=".28"/>`,
  // 哇哇：腳踏板的側面
  wah: `<path d="M3.4 11.2 6 4.2h4.2l2.6 7"/><path d="M1.8 12.4h12.4" stroke-opacity=".45"/>
        <path d="M6.2 8.6h3.6" stroke-opacity=".7"/>`,
  // 八度：兩條頻率差一倍的波
  octaver: `<path d="M1.6 7.4c1.4-2.6 2.8-2.6 4.2 0s2.8 2.6 4.2 0 2.8-2.6 4.2 0" stroke-opacity=".9"/>
            <path d="M1.6 11.6c1.4-1.4 2.8-1.4 4.2 0s2.8 1.4 4.2 0 2.8-1.4 4.2 0" stroke-opacity=".45"/>`,
  // 旋轉喇叭：轉動的號角
  rotary: `<circle cx="8" cy="8" r="5.6" stroke-opacity=".5"/>
           <path d="M8 8 11.6 5.2"/><circle cx="11.6" cy="5.2" r="1.6"/>
           <path d="M8 8 4.4 10.6" stroke-opacity=".4"/>`,
  // 磁帶回聲：兩顆磁盤與磁帶
  tapeecho: `<circle cx="4.4" cy="5.6" r="2.4"/><circle cx="11.6" cy="5.6" r="2.4"/>
             <path d="M2.6 10.2c1.6 1.8 3 2.6 5.4 2.6s3.8-.8 5.4-2.6" stroke-opacity=".7"/>
             <path d="M4.4 3.6v4M11.6 3.6v4" stroke-opacity=".4"/>`,
  // 鼓組膠合：鼓的側面
  drumglue: `<ellipse cx="8" cy="4.6" rx="5.6" ry="2.2"/>
             <path d="M2.4 4.6v6.4c0 1.2 2.5 2.2 5.6 2.2s5.6-1 5.6-2.2V4.6"/>
             <path d="M2.4 8.4c0 1.2 2.5 2.2 5.6 2.2s5.6-1 5.6-2.2" stroke-opacity=".45"/>`,
  // 雙軌：兩條錯開的波
  doubler: `<path d="M1.8 6.4c1.4-2.4 2.8-2.4 4.2 0s2.8 2.4 4.2 0 2.8-2.4 4.2 0"/>
            <path d="M1.8 10.4c1.4-2.4 2.8-2.4 4.2 0s2.8 2.4 4.2 0 2.8-2.4 4.2 0" stroke-opacity=".45"/>`,
  // 低頻增強：低頻下面多一層泛音
  bassenh: `<path d="M1.6 11.6c1.8 0 2.2-6 3.6-6s1.6 6 3.2 6 1.8-6 3.4-6 1.6 6 2.6 6"/>
            <path d="M1.6 13.4h12.8" stroke-opacity=".4"/>
            <path d="M4.2 4.2v-1.6M8 4.2v-2.4M11.8 4.2v-1.6" stroke-opacity=".7"/>`,
  // 低頻產生器：一顆很慢的低頻波
  sub: `<path d="M1.6 8c2.4-4 4.6-4 6.4-1.2M8 6.8c1.8 2.8 4 2.8 6.4-1.2" stroke-opacity=".9"/>
        <circle cx="8" cy="11.6" r="1.6" stroke-opacity=".6"/>`,
  // 削波器：波峰被切平
  clipper: `<path d="M1.8 8.2c1-2.4 1.8-2.4 2.8 0 .5 1.2.9 1.6 1.4 1.6h4c.5 0 .9-.4 1.4-1.6 1-2.4 1.8-2.4 2.8 0"/>
            <path d="M1.8 3.6h12.4M1.8 12.4h12.4" stroke-dasharray="1.4 1.6" stroke-opacity=".5"/>`,
};

export function fxIcon(type) {
  return S(PATHS[type] || `<circle cx="8" cy="8" r="5"/>`);
}
