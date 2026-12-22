// The two boots and opposite arms swing independently of the direction of travel.
export function Footballer({ number, seated = false }: { number?: number; seated?: boolean }) {
  return (
    <svg className="runner" viewBox="0 0 80 96" fill="none" aria-hidden="true">
      {!seated && <ellipse cx="36" cy="86" rx="26" ry="6" fill="#182711" opacity=".29" />}
      <g className="runner-turn">
        {seated ? (
          <g>
            <path d="M31 62l-8 5 2 13m24-18 8 5-2 13" stroke="#d68f61" strokeWidth="11" strokeLinejoin="round" />
            <path d="M24 72l1 8m31-8-1 8" stroke="white" strokeWidth="11"/>
            <path d="M18 81h11m22 0h11" stroke="#15252a" strokeWidth="9" strokeLinecap="round"/>
          </g>
        ) : <>
        <g className="runner-leg">
          <path d="M32 62l-2 18" stroke="#bf7950" strokeWidth="10" />
          <path d="M31 71l-1 11" stroke="white" strokeWidth="10" />
          <path d="M24 80h11l6 5q2 5-4 5H24q-3-3 0-10" fill="#15252a" />
          <path d="M25 85h6" stroke="#bdff62" strokeWidth="2" />
        </g>
        <g className="runner-leg runner-boot">
          <path d="M49 62l2 18" stroke="#e39b6d" strokeWidth="10" />
          <path d="M50 71l1 11" stroke="white" strokeWidth="10" />
          <path d="M45 80h11l6 5q2 5-4 5H45q-3-3 0-10" fill="#15252a" />
          <path d="M46 85h6" stroke="#bdff62" strokeWidth="2" />
        </g>
        </>}
        <g className="runner-body">
          <path d="M25 52h30l3 15-16 2-2-6-3 6-15-2z" fill="#19232c" />
          <path className="runner-arm" d="M57 42l6 12-2 6" stroke="#c0774b" strokeWidth="9" strokeLinecap="round" />
          <path className="runner-arm runner-near" d="M25 42l-8 12 2 6" stroke="#eaa481" strokeWidth="10" strokeLinecap="round" />
          <path d="M28 31h23q9 0 14 14l-10 5-2-4 2 13q-14 4-30 0l1-14-2 5-10-5q6-14 14-14" fill="var(--jersey)" />
          <path d="M27 42l3 14q12 3 24-1l1 4q-14 4-30 0z" fill="#102107" opacity=".18" />
          <path d="M16 42l9 5m30 0 8-5" stroke="var(--print)" strokeWidth="2.5" />
          <text x="42" y="55" fill="var(--print)" fontSize="13" fontWeight="bold" textAnchor="middle">{number}</text>
          <circle cx="43" cy="24" r="17" fill="#b36c48" />
          <path d="M28 22Q28 7 44 7t16 17q1 14-14 14T28 22" fill="#f3b488" />
          <path d="M27 27Q14 8 32 5q6-7 17-3 10-2 14 8l-4 8-5-5q-9 7-21 6v8Z" fill="#2b2424" />
          <path d="M28 13Q31 5 44 6" stroke="white" strokeWidth="3" strokeLinecap="round" opacity=".18" />
          <circle cx="31" cy="26" r="4.3" fill="#e29a70" />
          <path d="M44 22v3m11-4v3" stroke="#251f23" strokeWidth="3.6" strokeLinecap="round" />
          <path d="M47 31q4 2 6-1" stroke="#843e32" strokeWidth="1.7" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}
