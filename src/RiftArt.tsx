import * as React from "react";

export function RiftArt() {
  const prefix = React.useId();
  const paint = (name: string) => `url(#${prefix}-${name})`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 560 220"
      width="100%"
      height="100%"
      preserveAspectRatio="xMaxYMid meet"
      aria-hidden="true"
      focusable="false"
      style={{ display: "block" }}
    >
      <defs>
        <linearGradient id={`${prefix}-fade`}>
          <stop offset="0.12" stopColor="white" stopOpacity="0" />
          <stop offset="0.36" stopColor="white" stopOpacity=".28" />
          <stop offset="0.63" stopColor="white" />
        </linearGradient>
        <mask id={`${prefix}-veil`} maskUnits="userSpaceOnUse" x="0" y="0" width="560" height="220">
          <rect width="560" height="220" fill={paint("fade")} />
        </mask>
        <radialGradient id={`${prefix}-mist`}>
          <stop stopColor="#45ffdb" stopOpacity=".72" />
          <stop offset=".38" stopColor="#10cbbd" stopOpacity=".34" />
          <stop offset="1" stopColor="#2379a6" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${prefix}-light`}>
          <stop stopColor="#efffff" />
          <stop offset=".22" stopColor="#75ffdb" stopOpacity=".86" />
          <stop offset="1" stopColor="#1affc8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${prefix}-rock`} x2=".18" y2="1">
          <stop stopColor="#27566b" />
          <stop offset=".52" stopColor="#173347" />
          <stop offset="1" stopColor="#0b192a" />
        </linearGradient>
        <linearGradient id={`${prefix}-water`} x2="0" y2="1">
          <stop stopColor="#b8fff0" />
          <stop offset=".35" stopColor="#33dac8" />
          <stop offset="1" stopColor="#117e96" stopOpacity=".04" />
        </linearGradient>
        <linearGradient id={`${prefix}-jade`} x1=".2" x2=".78" y2="1">
          <stop stopColor="#effff9" />
          <stop offset=".36" stopColor="#56ffdb" />
          <stop offset=".68" stopColor="#09ae9d" />
          <stop offset="1" stopColor="#85ffed" />
        </linearGradient>
        <path
          id={`${prefix}-pine`}
          d="M0 0 3 12 1.4 11 5 19 2.6 18 7 26 4 25 9 34 1 32 1 38H-1L-1 32-9 35-4 25-7 27-3 17-5 19-1.5 10-3 12Z"
        />
        <g id={`${prefix}-grove`}>
          <use href={`#${prefix}-pine`} transform="translate(-17 12) scale(.68)" />
          <use href={`#${prefix}-pine`} transform="translate(-8 6) scale(.95)" />
          <use href={`#${prefix}-pine`} transform="translate(3 -9) scale(1.3)" />
          <use href={`#${prefix}-pine`} transform="translate(14 10) scale(.78)" />
          <use href={`#${prefix}-pine`} transform="translate(22 20) scale(.5)" />
        </g>
      </defs>

      <g mask={paint("veil")}>
        <ellipse cx="399" cy="113" rx="241" ry="150" fill={paint("mist")} opacity=".64" />
        <path fill="#67fbd7" opacity=".055" d="M187 143 386 28 310 95 457 0 373 115 519 31 421 164Z" />
        <path fill="#99e9ec" opacity=".12" d="m208 83 86-9-21 6 69-4-91 12 12-6ZM448 55l56-14-9 5 54-4-78 13 14-6Z" />
        <g fill="#a6fff1">
          <circle cx="280" cy="52" r=".9" />
          <circle cx="317" cy="69" r="1.2" />
          <circle cx="350" cy="28" r=".8" />
          <circle cx="465" cy="38" r="1.1" />
          <circle cx="491" cy="73" r=".7" />
          <path d="m328 39 1 4 3 1-3 1-1 4-1-4-3-1 3-1Zm146 39 .9 3 3 1-3 1-.9 3-1-3-3-1 3-1Z" />
        </g>

        {/* 远山与雾中的峡谷 */}
        <path fill="#245065" opacity=".64" d="M56 161 174 99 203 117 264 63 299 114 321 89 356 135 371 119 409 158 452 99 465 112 506 57 537 92 560 70V220H56Z" />
        <path fill="#5aa3ae" opacity=".42" d="m264 63 35 51-19-14-1 8-12-26-16 12Zm57 26 35 46-30-25-8 2 6-11Zm185-32-41 55 29-21-1-7 15-13 9 3Z" />
        <path fill="#1b3d52" d="m99 173 112-63 46 30 39-19 12-15 18 27 14-3 26 20 36 17 30-19 21-28 15 6 37-38 55 34v98H99Z" />
        <path fill="#327783" d="m308 106 18 27 14-3 26 20-29-11-4 5-14-6Zm197-18-37 38-15-6-21 28 24-16 8 7 22-18Z" />
        <ellipse cx="405" cy="164" rx="125" ry="51" fill={paint("mist")} />
        <path fill={paint("water")} d="M391 157h31l-24 6 27 5 9 6-50 9-12 5 57 12 17 20H309l39-9 33-5-35-12 12-14 57-9-25-6Z" />
        <path fill="#9cfff1" opacity=".63" d="M378 164h21l-6 1Zm27 6h35l-29 2Zm-39 10h24l-34 2Zm1 13 18 2-9 1Z" />

        {/* 环刻与晶体 */}
        <g transform="translate(405 88)">
          <circle r="82" fill={paint("mist")} />
          <g fill="none" stroke="#79fbe1">
            <circle r="62" strokeOpacity=".26" strokeWidth=".7" />
            <circle r="58" strokeOpacity=".62" strokeDasharray="1 6.59" strokeWidth="3" />
            <circle r="52" strokeOpacity=".64" strokeDasharray="61 8 7 5.68" transform="rotate(11)" />
            <circle r="43" strokeOpacity=".32" strokeWidth=".8" />
            <path strokeOpacity=".65" strokeWidth=".7" d="M-71 0H71M0-75V69M-42-42 42 42M-42 42 42-42" />
            {[0, 90, 180, 270].map((angle) => (
              <g key={angle} transform={`rotate(${angle})`}>
                <path fill="#123a46" stroke="#a3ffea" d="M0-69 4-62 0-55-4-62Z" />
                <path d="M-15-55-12-51-9-56M9-55l3 3 3-6M31-37l6-1-1 6-5 1Z" />
                <path strokeWidth="2" d="M20-59A62 62 0 0 1 44-44" />
              </g>
            ))}
          </g>
          <ellipse rx="39" ry="58" fill={paint("light")} opacity=".75" />
          <ellipse rx="76" ry="3" fill={paint("light")} />
          <path fill={paint("jade")} stroke="#bcfff5" strokeWidth="1.2" d="M0-44 24-2 0 45-24-2Z" />
          <path fill="#dcfffa" d="M0-44-6-8-24-2Z" />
          <path fill="#087e83" d="M0-44 24-2 9-9Z" />
          <path fill="#06465e" d="M24-2 0 45 8 5Z" />
          <path fill="#0a6972" d="M-24-2-8 5 0 45Z" />
          <path fill="#43ffcf" d="M-8 5 0 13 8 5 0 45Z" />
          <path fill="#f4fffa" d="M0-25 7-1 0 13-7-1Z" />
          <path fill="none" stroke="#d6fff5" strokeWidth=".85" d="M0-44 9-9 24-2 8 5 0 45-8 5-24-2-6-8ZM-8 5 0-25 8 5" />
          <path fill="#87ffde" d="m-29-23 4 8-5 4Zm59 33 3 4-6 9ZM-21 23l5 2 1 9ZM17-35l4 3-1 6Z" />
          <ellipse cy="46" rx="19" ry="5" fill={paint("light")} />
        </g>
        <path fill={paint("water")} opacity=".75" d="m405 131 2 27h-4Z" />
        <ellipse cx="405" cy="158" rx="36" ry="4" fill={paint("light")} />

        {/* 两岸岩壁与近景松林 */}
        <g fill="#10283a">
          <use href={`#${prefix}-grove`} transform="translate(290 122) scale(.7)" />
          <use href={`#${prefix}-grove`} transform="translate(337 146) scale(.44)" />
          <use href={`#${prefix}-grove`} transform="translate(484 116) scale(.78)" />
          <use href={`#${prefix}-pine`} transform="translate(458 137) scale(.46)" />
        </g>
        <path fill={paint("rock")} d="M66 141 188 91 222 104 232 121 270 125 281 145 316 149 326 160 358 162 348 173 325 182 316 203 289 220H66ZM560 91 516 103 504 133 487 138 477 149 451 154 448 168 429 181 447 188 463 220H560Z" />
        <path fill="#2c6673" d="m270 125 11 20 35 4 10 11 32 2-10 11-9-6-14 5-11-17-20 9 4-12-22-3Zm181 29 26-5 10-11 17-5 12-30 12-3-11 13-6 32-10-4-15 26 2-19-27 11-13 9Z" />
        <path fill="#59c8bb" opacity=".68" d="m276 144 40 5 10 11 32 2-26 2-10-2-8-11Zm175 10 26-5 10-11-8 14-26 4-5 12Z" />
        <g fill="#0a1826">
          <use href={`#${prefix}-grove`} transform="translate(221 116) scale(1.36)" />
          <use href={`#${prefix}-grove`} transform="translate(269 155) scale(.93)" />
          <use href={`#${prefix}-grove`} transform="translate(530 98) scale(1.65)" />
          <use href={`#${prefix}-grove`} transform="translate(493 150) scale(.88)" />
          <path d="M42 124 195 140 239 157 249 179 297 184 314 196 339 201 314 220H42ZM560 132 530 149 505 158 496 178 462 181 454 192 420 199 402 220H560Z" />
        </g>
        <path fill="#173247" d="m249 179 48 5 17 12-19-8-19 5Zm171 20 34-7 8-11 34-3-14 8-17-1-7 12-29 3-19 13Z" />
      </g>
    </svg>
  );
}
