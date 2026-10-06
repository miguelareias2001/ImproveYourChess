/** The chapter's iron jaw: its shields open as encounters are cleared. */
export function Devourer({ mood = 'idle', phase = 0, large = false }: { mood?: 'idle' | 'hit' | 'miss'; phase?: number; large?: boolean }) {
  return <svg class={`devourer ${mood} phase-${phase}${large ? ' large' : ''}`} viewBox="0 0 180 130" aria-hidden="true">
    <path class="dev-shadow" d="M18 111L8 86 24 45 42 19 66 8 90 18 114 8 138 19 156 45 172 86 162 111 136 124H44z" />
    <path class="dev-shell" d="M28 92L19 64 42 30 72 24 90 35 108 24 138 30 161 64 152 92 130 110H50z" />
    <path class="dev-brow" d={mood === 'hit' ? 'M40 49l26 15M66 49L40 64M114 49l26 15M140 49l-26 15' : 'M38 49l31 9M111 58l31-9'} />
    {mood !== 'hit' && <><path class="dev-eye" d="M44 58h18l-6 9H48z" /><path class="dev-eye" d="M118 58h18l-4 9h-8z" /></>}
    <path class="dev-mouth" d={mood === 'miss' ? 'M39 78Q90 108 141 78L137 100Q90 133 43 100z' : 'M39 78Q90 89 141 78L134 103Q90 122 46 103z'} />
    <path class="dev-teeth" d="M46 82l8 16 8-13 10 15 9-13 9 16 9-16 10 13 9-15 8 13 8-16M59 107l7-9 7 11M107 109l7-11 7 9" />
    <path class="dev-piece" d="M85 70h10v-5H85zM84 65h12l-3-9h-6z" />
    {phase > 0 && <path class="dev-crack" d="M90 20l-9 17 13 9-8 19M27 72l15-5-7-12" />}
  </svg>;
}
