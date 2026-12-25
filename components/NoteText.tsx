import React from 'react'
import { noteParts } from '@/lib/note-link'

/**
 * A partner note as React text. Only the name sign file line becomes a link (opens in a new tab, no referrer, no
 * opener); everything else stays plain text, never markup.
 */
export function NoteText({ body }: { body: string }) {
  return (
    <>
      {noteParts(body).map((part, index) =>
        part.href ? (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            data-driver-focus=""
            style={{ color: 'inherit', textDecoration: 'underline', overflowWrap: 'anywhere' }}
          >
            {part.text}
          </a>
        ) : (
          <React.Fragment key={index}>{part.text}</React.Fragment>
        ),
      )}
    </>
  )
}
