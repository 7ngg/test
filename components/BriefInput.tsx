'use client';

import type { ChangeEvent } from 'react';

const EXAMPLES = [
  '3 bedrooms, 2 bathrooms, open plan kitchen and living, master ensuite, entrance from the south',
  '4 bedrooms, 2 baths, separate dining, study, double garage, utility room',
  '2 bedrooms, 1 bath, open plan, south-facing living room',
  'compact studio, 42 m², kitchen open to the living space',
];

interface Props {
  value: string;
  onChange: (value: string) => void;
  parsing: boolean;
  usedModel: boolean | null;
}

export function BriefInput({ value, onChange, parsing, usedModel }: Props) {
  return (
    <section className="panel">
      <header>
        <h2>Brief</h2>
        {parsing ? (
          <span className="panel-note">reading…</span>
        ) : usedModel === false ? (
          <span className="panel-note">keyword parser</span>
        ) : usedModel === true ? (
          <span className="panel-note">parsed by Gemini</span>
        ) : null}
      </header>

      <div className="panel-body">
        <textarea
          className="brief"
          value={value}
          spellCheck={false}
          placeholder="Describe the home in your own words — rooms, sizes, what should open onto what, which way the front door faces."
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
        />

        <div className="examples">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              className="chip"
              title={example}
              onClick={() => onChange(example)}
            >
              {example.split(',')[0]}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
