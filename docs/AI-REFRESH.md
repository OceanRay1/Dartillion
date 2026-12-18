# Refreshing the existing prompts with an AI

The 71 prompts below already exist (word puzzles are left out: the dictionary fills them).
Each batch is a complete message for the AI. Send one batch at a time, then:

1. Paste the AI's YAML into `content/inbox.yaml`, replacing what was there (the ```yaml fence can stay).
2. `npm run content:import -- --dry`: for each prompt it shows `UPDATED <ID>`, how many new answers,
   nicknames and not-answers it would add, and the answer count before and after. Nothing is written.
3. `npm run content:import`: merges them in, repopulates and lints. Check `ERROR` lines, if any.

Because every item carries an `id:`, the importer adds to that prompt instead of creating a new one.
Existing answers keep their names and order; the AI's new answers go after them; hand-written Lone Pines
are kept. A batch can be re-run safely: anything already there is skipped.

Spot-check what the AI adds (`content:list`, or the prompt file) before scheduling: a seed answer
is accepted without a second source.

### Batch 1 of 8

```text
You are generating accurate, clean answer banks for "Dartillion," a Krillion-style Dartmouth College trivia game. These prompts already exist in the game; your answers will be ADDED to their current answer banks, so give the most complete accurate list you can.

Output ONLY a valid YAML list inside a ```yaml code block, with NO commentary before or after. (Using a code block preserves indentation when copying.) Use strictly 2-space indentation for keys and 4-space indentation for list items, matching this exact shape:

- id: <id>
  text: "<prompt text>"
  family: <family>
  seed:
    - "Canonical Answer | nickname | nickname"
    - "Another Canonical Answer | nickname"
  notAnswers:
    - "tempting wrong answer"
  lonePineCandidate: "Canonical Answer"

Field rules:
- id, family, text: copy them exactly as given for each prompt. Never change, merge or skip an id.
- text: in double quotes, with no backticks.
- seed: each item is the canonical name first, then optional nicknames, separated by " | ". Put nicknames on the same line. Never give a nickname its own item.
- notAnswers: only real tempting wrong answers, such as generic words or things in the wrong category.
- lonePineCandidate: must be the canonical name of one seed item, exactly as written there. Pick a real but less famous one.
- The "(scope: …)" after a prompt is guidance for you only. Do not output it.
- Do not write an aliases field. Do not add any other fields.

Rules:
1. No duplicate entities. Every seed item must be a distinct real-world entity. Put an abbreviation or alternate name only after " | " on the entity it belongs to, never as a separate item (so "Class of 1953 Commons | FoCo", not two items).
2. No padding. Do not list sub-events, variations or sub-components of an entity you have already listed (no "Winter Carnival Ice Sculpture" next to "Winter Carnival"). Do not generate repeated templated entries.
3. Accuracy over length. Stop when you run out of answers you are genuinely confident exist. Never pad with guesses, minor variations or borderline fits to reach a count.
4. Unique nicknames. Each nickname may appear on only one seed item, and it must not be the same as any other canonical name in the list.
5. Exact category fit. Every seed item must satisfy the prompt text exactly (and its scope). Put borderline or related-but-wrong things into notAnswers.
6. Self-check before outputting: confirm that lonePineCandidate appears as a canonical name in seed, that no nickname repeats across items, and that every seed item really exists at Dartmouth (or is what the prompt asks for). Remove anything you are not sure of.
7. Indentation check: every key after `- id:` must be indented 2 spaces, and every list item under `seed:` and `notAnswers:` must be indented 4 spaces.
8. Most common first. Order each seed list from the answer most players would think of to the most obscure.

Prompts for this batch:
1. id: ATH-0001, family: athletics, text: "Name a varsity or club sport at Dartmouth" (scope: Any sport Dartmouth fields a varsity or club team in, men’s, women’s or coed.)
2. id: ATH-0002, family: athletics, text: "Name a PE class or intramural sport at Dartmouth" (scope: Classes that count toward the physical education requirement, or intramural sports.)
3. id: ATH-0003, family: athletics, text: "Name a Dartmouth athletics venue" (scope: Stadiums, arenas, fields, boathouses and ski areas Dartmouth teams use.)
4. id: ATH-0004, family: athletics, text: "Name a team the Big Green plays against" (scope: Any college Dartmouth varsity teams compete against, in the Ivy League or out of it.)
5. id: HIST-0001, family: history, text: "Name a Dartmouth tradition that no longer exists" (scope: Anything once held or done regularly at Dartmouth that has since stopped.)
6. id: HIST-0002, family: history, text: "Name a person a Dartmouth building, school or hall is named after" (scope: The person, not the building: Baker, Hopkins, Rockefeller and so on.)
7. id: HIST-0003, family: history, text: "Name a covered bridge in New Hampshire or Vermont" (scope: Any covered bridge in either state, standing today. Use its usual name.)
8. id: HIST-0004, family: history, text: "Name a former name of a Dartmouth building, place or program" (scope: What a campus place or program used to be called. Its current name doesn’t count.)
9. id: HIST-0005, family: history, text: "Name a Dartmouth invention, discovery or first" (scope: Things invented, coined, discovered or done first at Dartmouth or by its people.)
10. id: LIFE-0001, family: life, text: "Name a piece of Dartmouth slang" (scope: Words, nicknames and abbreviations students use for Dartmouth things. General college slang doesn't count.)
```

### Batch 2 of 8

```text
You are generating accurate, clean answer banks for "Dartillion," a Krillion-style Dartmouth College trivia game. These prompts already exist in the game; your answers will be ADDED to their current answer banks, so give the most complete accurate list you can.

Output ONLY a valid YAML list inside a ```yaml code block, with NO commentary before or after. (Using a code block preserves indentation when copying.) Use strictly 2-space indentation for keys and 4-space indentation for list items, matching this exact shape:

- id: <id>
  text: "<prompt text>"
  family: <family>
  seed:
    - "Canonical Answer | nickname | nickname"
    - "Another Canonical Answer | nickname"
  notAnswers:
    - "tempting wrong answer"
  lonePineCandidate: "Canonical Answer"

Field rules:
- id, family, text: copy them exactly as given for each prompt. Never change, merge or skip an id.
- text: in double quotes, with no backticks.
- seed: each item is the canonical name first, then optional nicknames, separated by " | ". Put nicknames on the same line. Never give a nickname its own item.
- notAnswers: only real tempting wrong answers, such as generic words or things in the wrong category.
- lonePineCandidate: must be the canonical name of one seed item, exactly as written there. Pick a real but less famous one.
- The "(scope: …)" after a prompt is guidance for you only. Do not output it.
- Do not write an aliases field. Do not add any other fields.

Rules:
1. No duplicate entities. Every seed item must be a distinct real-world entity. Put an abbreviation or alternate name only after " | " on the entity it belongs to, never as a separate item (so "Class of 1953 Commons | FoCo", not two items).
2. No padding. Do not list sub-events, variations or sub-components of an entity you have already listed (no "Winter Carnival Ice Sculpture" next to "Winter Carnival"). Do not generate repeated templated entries.
3. Accuracy over length. Stop when you run out of answers you are genuinely confident exist. Never pad with guesses, minor variations or borderline fits to reach a count.
4. Unique nicknames. Each nickname may appear on only one seed item, and it must not be the same as any other canonical name in the list.
5. Exact category fit. Every seed item must satisfy the prompt text exactly (and its scope). Put borderline or related-but-wrong things into notAnswers.
6. Self-check before outputting: confirm that lonePineCandidate appears as a canonical name in seed, that no nickname repeats across items, and that every seed item really exists at Dartmouth (or is what the prompt asks for). Remove anything you are not sure of.
7. Indentation check: every key after `- id:` must be indented 2 spaces, and every list item under `seed:` and `notAnswers:` must be indented 4 spaces.
8. Most common first. Order each seed list from the answer most players would think of to the most obscure.

Prompts for this batch:
1. id: LIFE-0002, family: life, text: "Name a major or minor offered at Dartmouth" (scope: Any undergraduate major or minor in the Arts and Sciences, including programs like Quantitative Social Science.)
2. id: LIFE-0003, family: life, text: "Name a Dartmouth acronym or abbreviation" (scope: Initialisms and abbreviations students use for Dartmouth places, offices, programs and groups.)
3. id: LIFE-0004, family: life, text: "Name a student performing arts group" (scope: A cappella, dance, theater, comedy, music and spoken-word groups run by or for undergraduates.)
4. id: LIFE-0005, family: life, text: "Name a job a student can have on campus" (scope: Paid or volunteer roles undergraduates hold at Dartmouth.)
5. id: LIFE-0006, family: life, text: "Name something served at a Dartmouth dining location" (scope: Foods and drinks you can get at FoCo, Collis, Novack, the Courtyard Café or other DDS spots.)
6. id: LIFE-0007, family: life, text: "Name a place Dartmouth students go for an off-campus study term" (scope: Cities, countries or programs offered as Dartmouth FSPs, LSAs or exchanges.)
7. id: LIFE-0008, family: life, text: "Name something you have to do to graduate from Dartmouth" (scope: Degree requirements and the other boxes every undergrad has to check. The swim test counts.)
8. id: LIFE-0009, family: life, text: "Name a student club or organization at Dartmouth" (scope: Any recognized undergraduate club, group or student organization.)
9. id: LIFE-0010, family: life, text: "Name a campus newspaper, magazine, radio station or other student media" (scope: Publications, broadcasters and media groups by or for Dartmouth students, past or present.)
10. id: LIFE-0011, family: life, text: "Name a Greek house or undergraduate society at Dartmouth" (scope: Fraternities, sororities, gender-inclusive houses and senior societies, past or present.)
```

### Batch 3 of 8

```text
You are generating accurate, clean answer banks for "Dartillion," a Krillion-style Dartmouth College trivia game. These prompts already exist in the game; your answers will be ADDED to their current answer banks, so give the most complete accurate list you can.

Output ONLY a valid YAML list inside a ```yaml code block, with NO commentary before or after. (Using a code block preserves indentation when copying.) Use strictly 2-space indentation for keys and 4-space indentation for list items, matching this exact shape:

- id: <id>
  text: "<prompt text>"
  family: <family>
  seed:
    - "Canonical Answer | nickname | nickname"
    - "Another Canonical Answer | nickname"
  notAnswers:
    - "tempting wrong answer"
  lonePineCandidate: "Canonical Answer"

Field rules:
- id, family, text: copy them exactly as given for each prompt. Never change, merge or skip an id.
- text: in double quotes, with no backticks.
- seed: each item is the canonical name first, then optional nicknames, separated by " | ". Put nicknames on the same line. Never give a nickname its own item.
- notAnswers: only real tempting wrong answers, such as generic words or things in the wrong category.
- lonePineCandidate: must be the canonical name of one seed item, exactly as written there. Pick a real but less famous one.
- The "(scope: …)" after a prompt is guidance for you only. Do not output it.
- Do not write an aliases field. Do not add any other fields.

Rules:
1. No duplicate entities. Every seed item must be a distinct real-world entity. Put an abbreviation or alternate name only after " | " on the entity it belongs to, never as a separate item (so "Class of 1953 Commons | FoCo", not two items).
2. No padding. Do not list sub-events, variations or sub-components of an entity you have already listed (no "Winter Carnival Ice Sculpture" next to "Winter Carnival"). Do not generate repeated templated entries.
3. Accuracy over length. Stop when you run out of answers you are genuinely confident exist. Never pad with guesses, minor variations or borderline fits to reach a count.
4. Unique nicknames. Each nickname may appear on only one seed item, and it must not be the same as any other canonical name in the list.
5. Exact category fit. Every seed item must satisfy the prompt text exactly (and its scope). Put borderline or related-but-wrong things into notAnswers.
6. Self-check before outputting: confirm that lonePineCandidate appears as a canonical name in seed, that no nickname repeats across items, and that every seed item really exists at Dartmouth (or is what the prompt asks for). Remove anything you are not sure of.
7. Indentation check: every key after `- id:` must be indented 2 spaces, and every list item under `seed:` and `notAnswers:` must be indented 4 spaces.
8. Most common first. Order each seed list from the answer most players would think of to the most obscure.

Prompts for this batch:
1. id: LIFE-0012, family: life, text: "Name a language you can study at Dartmouth" (scope: Any language taught in Dartmouth courses, modern or ancient.)
2. id: OUT-0001, family: out, text: "Name a peak, trail or building on Mount Moosilauke" (scope: Anything on Dartmouth's mountain, past or present.)
3. id: OUT-0002, family: out, text: "Name a lake, pond, river or brook within 30 minutes of campus" (scope: Any named body of water you could drive to from Hanover in about half an hour.)
4. id: OUT-0003, family: out, text: "Name a museum or gallery within an hour of Hanover" (scope: Art, history and science museums, galleries and nature centers in New Hampshire or Vermont within about an hour’s drive.)
5. id: OUT-0004, family: out, text: "Name an animal you might spot around Hanover" (scope: Wild animals native to or common in the Upper Valley: mammals, birds, fish, reptiles, amphibians and insects all count.)
6. id: OUT-0005, family: out, text: "Name a ski area within two hours of Hanover" (scope: Downhill or Nordic ski areas in New Hampshire, Vermont or Massachusetts within about a two-hour drive.)
7. id: OUT-0006, family: out, text: "Name a river in New Hampshire or Vermont" (scope: Any named river in either state.)
8. id: OUT-0007, family: out, text: "Name a hiking trail or mountain within an hour of campus" (scope: Named peaks, hills and trails within about an hour’s drive of Hanover.)
9. id: OUT-0008, family: out, text: "Name a kind of tree you’d see around campus" (scope: Trees growing in Hanover and the Upper Valley. Common names are fine.)
10. id: OUT-0009, family: out, text: "Name a winter activity you can do near Hanover" (scope: Outdoor things to do in the snow and cold around the Upper Valley.)
```

### Batch 4 of 8

```text
You are generating accurate, clean answer banks for "Dartillion," a Krillion-style Dartmouth College trivia game. These prompts already exist in the game; your answers will be ADDED to their current answer banks, so give the most complete accurate list you can.

Output ONLY a valid YAML list inside a ```yaml code block, with NO commentary before or after. (Using a code block preserves indentation when copying.) Use strictly 2-space indentation for keys and 4-space indentation for list items, matching this exact shape:

- id: <id>
  text: "<prompt text>"
  family: <family>
  seed:
    - "Canonical Answer | nickname | nickname"
    - "Another Canonical Answer | nickname"
  notAnswers:
    - "tempting wrong answer"
  lonePineCandidate: "Canonical Answer"

Field rules:
- id, family, text: copy them exactly as given for each prompt. Never change, merge or skip an id.
- text: in double quotes, with no backticks.
- seed: each item is the canonical name first, then optional nicknames, separated by " | ". Put nicknames on the same line. Never give a nickname its own item.
- notAnswers: only real tempting wrong answers, such as generic words or things in the wrong category.
- lonePineCandidate: must be the canonical name of one seed item, exactly as written there. Pick a real but less famous one.
- The "(scope: …)" after a prompt is guidance for you only. Do not output it.
- Do not write an aliases field. Do not add any other fields.

Rules:
1. No duplicate entities. Every seed item must be a distinct real-world entity. Put an abbreviation or alternate name only after " | " on the entity it belongs to, never as a separate item (so "Class of 1953 Commons | FoCo", not two items).
2. No padding. Do not list sub-events, variations or sub-components of an entity you have already listed (no "Winter Carnival Ice Sculpture" next to "Winter Carnival"). Do not generate repeated templated entries.
3. Accuracy over length. Stop when you run out of answers you are genuinely confident exist. Never pad with guesses, minor variations or borderline fits to reach a count.
4. Unique nicknames. Each nickname may appear on only one seed item, and it must not be the same as any other canonical name in the list.
5. Exact category fit. Every seed item must satisfy the prompt text exactly (and its scope). Put borderline or related-but-wrong things into notAnswers.
6. Self-check before outputting: confirm that lonePineCandidate appears as a canonical name in seed, that no nickname repeats across items, and that every seed item really exists at Dartmouth (or is what the prompt asks for). Remove anything you are not sure of.
7. Indentation check: every key after `- id:` must be indented 2 spaces, and every list item under `seed:` and `notAnswers:` must be indented 4 spaces.
8. Most common first. Order each seed list from the answer most players would think of to the most obscure.

Prompts for this batch:
1. id: OUT-0010, family: out, text: "Name a DOC club, cabin or trip" (scope: Clubs under the Dartmouth Outing Club, its cabins and lodges, and its signature trips.)
2. id: OUT-0011, family: out, text: "Name a state park or state forest in New Hampshire or Vermont" (scope: Any state park, forest or recreation area in either state.)
3. id: PEOP-0001, family: people, text: "Name a notable person who attended Dartmouth" (scope: Graduated or not. Faculty and presidents count only if they were also students.)
4. id: PEOP-0002, family: people, text: "Name a cultural celebration or heritage event on campus" (scope: Holidays, heritage months and cultural festivals that Dartmouth students mark with events.)
5. id: PEOP-0003, family: people, text: "Name a movie, show or book made by a Dartmouth alum or set at Dartmouth" (scope: Written, created, produced or directed by an alum, or set at Dartmouth. Acting in it doesn’t count.)
6. id: PEOP-0004, family: people, text: "Name a fellowship, scholarship or prize Dartmouth students win" (scope: Major national and international awards, plus Dartmouth’s own named prizes and fellowships.)
7. id: PLACE-0001, family: place, text: "Name a place to eat on campus or in downtown Hanover" (scope: Dining halls, cafés, snack bars and restaurants on campus or along Main Street and Lebanon Street. Grocery stores count only if they have a café counter.)
8. id: PLACE-0002, family: place, text: "Name a residence hall at Dartmouth" (scope: Any undergraduate dorm, past or present. Fraternity and sorority houses don’t count.)
9. id: PLACE-0003, family: place, text: "Name a library or study spot on campus" (scope: Libraries, reading rooms and the spaces students actually study in.)
10. id: PLACE-0004, family: place, text: "Name a research center or institute at Dartmouth" (scope: Centers, institutes and labs, from the Rockefeller Center to the Dickey Center.)
```

### Batch 5 of 8

```text
You are generating accurate, clean answer banks for "Dartillion," a Krillion-style Dartmouth College trivia game. These prompts already exist in the game; your answers will be ADDED to their current answer banks, so give the most complete accurate list you can.

Output ONLY a valid YAML list inside a ```yaml code block, with NO commentary before or after. (Using a code block preserves indentation when copying.) Use strictly 2-space indentation for keys and 4-space indentation for list items, matching this exact shape:

- id: <id>
  text: "<prompt text>"
  family: <family>
  seed:
    - "Canonical Answer | nickname | nickname"
    - "Another Canonical Answer | nickname"
  notAnswers:
    - "tempting wrong answer"
  lonePineCandidate: "Canonical Answer"

Field rules:
- id, family, text: copy them exactly as given for each prompt. Never change, merge or skip an id.
- text: in double quotes, with no backticks.
- seed: each item is the canonical name first, then optional nicknames, separated by " | ". Put nicknames on the same line. Never give a nickname its own item.
- notAnswers: only real tempting wrong answers, such as generic words or things in the wrong category.
- lonePineCandidate: must be the canonical name of one seed item, exactly as written there. Pick a real but less famous one.
- The "(scope: …)" after a prompt is guidance for you only. Do not output it.
- Do not write an aliases field. Do not add any other fields.

Rules:
1. No duplicate entities. Every seed item must be a distinct real-world entity. Put an abbreviation or alternate name only after " | " on the entity it belongs to, never as a separate item (so "Class of 1953 Commons | FoCo", not two items).
2. No padding. Do not list sub-events, variations or sub-components of an entity you have already listed (no "Winter Carnival Ice Sculpture" next to "Winter Carnival"). Do not generate repeated templated entries.
3. Accuracy over length. Stop when you run out of answers you are genuinely confident exist. Never pad with guesses, minor variations or borderline fits to reach a count.
4. Unique nicknames. Each nickname may appear on only one seed item, and it must not be the same as any other canonical name in the list.
5. Exact category fit. Every seed item must satisfy the prompt text exactly (and its scope). Put borderline or related-but-wrong things into notAnswers.
6. Self-check before outputting: confirm that lonePineCandidate appears as a canonical name in seed, that no nickname repeats across items, and that every seed item really exists at Dartmouth (or is what the prompt asks for). Remove anything you are not sure of.
7. Indentation check: every key after `- id:` must be indented 2 spaces, and every list item under `seed:` and `notAnswers:` must be indented 4 spaces.
8. Most common first. Order each seed list from the answer most players would think of to the most obscure.

Prompts for this batch:
1. id: PLACE-0005, family: place, text: "Name a place on campus to work out or play sports" (scope: Gyms, fields, rinks, courts, pools and trails that Dartmouth students use.)
2. id: PLACE-0006, family: place, text: "Name a building at Dartmouth where you’d go to class" (scope: Academic buildings with classrooms, labs or lecture halls, past or present.)
3. id: PLACE-0007, family: place, text: "Name a building on or facing the Green" (scope: Any building whose front faces the Dartmouth Green, past or present.)
4. id: PLACE-0008, family: place, text: "Name a dorm cluster, house community or quad" (scope: Groupings of residence halls and the six house communities.)
5. id: PLACE-0009, family: place, text: "Name a statue, sculpture or piece of public art on campus" (scope: Outdoor sculptures, murals and public art at Dartmouth, past or present.)
6. id: PLACE-0010, family: place, text: "Name a room, stage, gallery or space in the Hop or the Hood" (scope: Named theaters, galleries, studios and spaces in the Hopkins Center or the Hood Museum.)
7. id: PLACE-0011, family: place, text: "Name a building at Dartmouth with “Hall” in its name" (scope: Any campus building named something Hall, past or present.)
8. id: PLACE-0012, family: place, text: "Name a pond, field or open space on campus" (scope: Lawns, greens, ponds, parks and outdoor spaces on or next to campus.)
9. id: PLACE-0013, family: place, text: "Name something called “Dartmouth ___”" (scope: Anything whose name starts with Dartmouth: places, groups, publications, events. Type the whole name or just what follows Dartmouth.)
10. id: PLACE-0014, family: place, text: "Name something you’d see on a Dartmouth campus tour" (scope: Buildings, spaces and sights a tour guide points out.)
```

### Batch 6 of 8

```text
You are generating accurate, clean answer banks for "Dartillion," a Krillion-style Dartmouth College trivia game. These prompts already exist in the game; your answers will be ADDED to their current answer banks, so give the most complete accurate list you can.

Output ONLY a valid YAML list inside a ```yaml code block, with NO commentary before or after. (Using a code block preserves indentation when copying.) Use strictly 2-space indentation for keys and 4-space indentation for list items, matching this exact shape:

- id: <id>
  text: "<prompt text>"
  family: <family>
  seed:
    - "Canonical Answer | nickname | nickname"
    - "Another Canonical Answer | nickname"
  notAnswers:
    - "tempting wrong answer"
  lonePineCandidate: "Canonical Answer"

Field rules:
- id, family, text: copy them exactly as given for each prompt. Never change, merge or skip an id.
- text: in double quotes, with no backticks.
- seed: each item is the canonical name first, then optional nicknames, separated by " | ". Put nicknames on the same line. Never give a nickname its own item.
- notAnswers: only real tempting wrong answers, such as generic words or things in the wrong category.
- lonePineCandidate: must be the canonical name of one seed item, exactly as written there. Pick a real but less famous one.
- The "(scope: …)" after a prompt is guidance for you only. Do not output it.
- Do not write an aliases field. Do not add any other fields.

Rules:
1. No duplicate entities. Every seed item must be a distinct real-world entity. Put an abbreviation or alternate name only after " | " on the entity it belongs to, never as a separate item (so "Class of 1953 Commons | FoCo", not two items).
2. No padding. Do not list sub-events, variations or sub-components of an entity you have already listed (no "Winter Carnival Ice Sculpture" next to "Winter Carnival"). Do not generate repeated templated entries.
3. Accuracy over length. Stop when you run out of answers you are genuinely confident exist. Never pad with guesses, minor variations or borderline fits to reach a count.
4. Unique nicknames. Each nickname may appear on only one seed item, and it must not be the same as any other canonical name in the list.
5. Exact category fit. Every seed item must satisfy the prompt text exactly (and its scope). Put borderline or related-but-wrong things into notAnswers.
6. Self-check before outputting: confirm that lonePineCandidate appears as a canonical name in seed, that no nickname repeats across items, and that every seed item really exists at Dartmouth (or is what the prompt asks for). Remove anything you are not sure of.
7. Indentation check: every key after `- id:` must be indented 2 spaces, and every list item under `seed:` and `notAnswers:` must be indented 4 spaces.
8. Most common first. Order each seed list from the answer most players would think of to the most obscure.

Prompts for this batch:
1. id: TRAD-0001, family: trad, text: "Name a Winter Carnival event or tradition" (scope: Past or present both count. Parties and general winter activities don't.)
2. id: TRAD-0002, family: trad, text: "Name a Big Weekend or other annual campus event" (scope: Anything held every year by the College, the classes or student groups. Ordinary parties don’t count.)
3. id: TRAD-0003, family: trad, text: "Name something on a First-Year Trips packing list" (scope: Gear, clothes or supplies a trippee is told to bring.)
4. id: TRAD-0004, family: trad, text: "Name something students do on the Green" (scope: Activities, events and traditions that happen on the Dartmouth Green.)
5. id: TRAD-0005, family: trad, text: "Name a Homecoming tradition" (scope: Anything that is, or was, part of Dartmouth Homecoming weekend.)
6. id: TRAD-0006, family: trad, text: "Name a Dartmouth symbol or mascot, official or not" (scope: Anything that stands for Dartmouth: emblems, colors, mascots, nicknames and icons. Retired mascots don’t count.)
7. id: TRAD-0007, family: trad, text: "Name a type of First-Year Trip" (scope: The kinds of trips trippees can choose: hiking, paddling, cabin camping and so on.)
8. id: TRAD-0008, family: trad, text: "Name a Commencement or senior-year tradition" (scope: Things seniors do in their last term, at Class Day or at Commencement.)
9. id: TRAD-0009, family: trad, text: "Name something that happens on First-Year Trips" (scope: Moments, traditions and rituals of DOC First-Year Trips, from the bus ride to the Lodj.)
10. id: TRAD-0010, family: trad, text: "Name a Green Key tradition or event" (scope: Anything that is, or was, part of Green Key weekend in the spring.)
```

### Batch 7 of 8

```text
You are generating accurate, clean answer banks for "Dartillion," a Krillion-style Dartmouth College trivia game. These prompts already exist in the game; your answers will be ADDED to their current answer banks, so give the most complete accurate list you can.

Output ONLY a valid YAML list inside a ```yaml code block, with NO commentary before or after. (Using a code block preserves indentation when copying.) Use strictly 2-space indentation for keys and 4-space indentation for list items, matching this exact shape:

- id: <id>
  text: "<prompt text>"
  family: <family>
  seed:
    - "Canonical Answer | nickname | nickname"
    - "Another Canonical Answer | nickname"
  notAnswers:
    - "tempting wrong answer"
  lonePineCandidate: "Canonical Answer"

Field rules:
- id, family, text: copy them exactly as given for each prompt. Never change, merge or skip an id.
- text: in double quotes, with no backticks.
- seed: each item is the canonical name first, then optional nicknames, separated by " | ". Put nicknames on the same line. Never give a nickname its own item.
- notAnswers: only real tempting wrong answers, such as generic words or things in the wrong category.
- lonePineCandidate: must be the canonical name of one seed item, exactly as written there. Pick a real but less famous one.
- The "(scope: …)" after a prompt is guidance for you only. Do not output it.
- Do not write an aliases field. Do not add any other fields.

Rules:
1. No duplicate entities. Every seed item must be a distinct real-world entity. Put an abbreviation or alternate name only after " | " on the entity it belongs to, never as a separate item (so "Class of 1953 Commons | FoCo", not two items).
2. No padding. Do not list sub-events, variations or sub-components of an entity you have already listed (no "Winter Carnival Ice Sculpture" next to "Winter Carnival"). Do not generate repeated templated entries.
3. Accuracy over length. Stop when you run out of answers you are genuinely confident exist. Never pad with guesses, minor variations or borderline fits to reach a count.
4. Unique nicknames. Each nickname may appear on only one seed item, and it must not be the same as any other canonical name in the list.
5. Exact category fit. Every seed item must satisfy the prompt text exactly (and its scope). Put borderline or related-but-wrong things into notAnswers.
6. Self-check before outputting: confirm that lonePineCandidate appears as a canonical name in seed, that no nickname repeats across items, and that every seed item really exists at Dartmouth (or is what the prompt asks for). Remove anything you are not sure of.
7. Indentation check: every key after `- id:` must be indented 2 spaces, and every list item under `seed:` and `notAnswers:` must be indented 4 spaces.
8. Most common first. Order each seed list from the answer most players would think of to the most obscure.

Prompts for this batch:
1. id: TRAD-0011, family: trad, text: "Name a tradition tied to your class year" (scope: Traditions that follow a class through Dartmouth: things only first-years, sophomores, juniors or seniors do.)
2. id: TRAD-0012, family: trad, text: "Name a Dartmouth tradition from any season" (scope: Any recurring Dartmouth tradition, past or present, from the Bonfire to the Polar Bear Swim.)
3. id: UV-0001, family: hanover, text: "Name a town or village in the Upper Valley" (scope: Either side of the Connecticut River. Hanover itself doesn't count; you're already there.)
4. id: UV-0002, family: hanover, text: "Name a street or road in Hanover" (scope: Any named road inside the town of Hanover, NH, including its villages.)
5. id: UV-0003, family: hanover, text: "Name a New England city or town worth a road trip" (scope: Any city or town in New England over about 15,000 people. Hanover itself doesn’t count.)
6. id: UV-0004, family: hanover, text: "Name a weather or seasonal word every Hanover student learns" (scope: Words for New England weather, seasons and what they do to campus. Not just any weather word: think “mud season.”)
7. id: UV-0005, family: hanover, text: "Name a famous New Hampshire or Vermont landmark" (scope: Natural or human-made places either state is known for.)
8. id: UV-0006, family: hanover, text: "Name a food or drink New England is known for" (scope: Dishes, products and brands associated with any of the six New England states.)
9. id: UV-0007, family: hanover, text: "Name a shop or business in downtown Hanover (not a restaurant)" (scope: Stores, banks, theaters, hotels and services on or near Main Street. Restaurants and cafés are a different prompt.)
10. id: UV-0008, family: hanover, text: "Name a college or university in New England" (scope: Any accredited college or university in the six New England states. Dartmouth doesn’t count.)
```

### Batch 8 of 8

```text
You are generating accurate, clean answer banks for "Dartillion," a Krillion-style Dartmouth College trivia game. These prompts already exist in the game; your answers will be ADDED to their current answer banks, so give the most complete accurate list you can.

Output ONLY a valid YAML list inside a ```yaml code block, with NO commentary before or after. (Using a code block preserves indentation when copying.) Use strictly 2-space indentation for keys and 4-space indentation for list items, matching this exact shape:

- id: <id>
  text: "<prompt text>"
  family: <family>
  seed:
    - "Canonical Answer | nickname | nickname"
    - "Another Canonical Answer | nickname"
  notAnswers:
    - "tempting wrong answer"
  lonePineCandidate: "Canonical Answer"

Field rules:
- id, family, text: copy them exactly as given for each prompt. Never change, merge or skip an id.
- text: in double quotes, with no backticks.
- seed: each item is the canonical name first, then optional nicknames, separated by " | ". Put nicknames on the same line. Never give a nickname its own item.
- notAnswers: only real tempting wrong answers, such as generic words or things in the wrong category.
- lonePineCandidate: must be the canonical name of one seed item, exactly as written there. Pick a real but less famous one.
- The "(scope: …)" after a prompt is guidance for you only. Do not output it.
- Do not write an aliases field. Do not add any other fields.

Rules:
1. No duplicate entities. Every seed item must be a distinct real-world entity. Put an abbreviation or alternate name only after " | " on the entity it belongs to, never as a separate item (so "Class of 1953 Commons | FoCo", not two items).
2. No padding. Do not list sub-events, variations or sub-components of an entity you have already listed (no "Winter Carnival Ice Sculpture" next to "Winter Carnival"). Do not generate repeated templated entries.
3. Accuracy over length. Stop when you run out of answers you are genuinely confident exist. Never pad with guesses, minor variations or borderline fits to reach a count.
4. Unique nicknames. Each nickname may appear on only one seed item, and it must not be the same as any other canonical name in the list.
5. Exact category fit. Every seed item must satisfy the prompt text exactly (and its scope). Put borderline or related-but-wrong things into notAnswers.
6. Self-check before outputting: confirm that lonePineCandidate appears as a canonical name in seed, that no nickname repeats across items, and that every seed item really exists at Dartmouth (or is what the prompt asks for). Remove anything you are not sure of.
7. Indentation check: every key after `- id:` must be indented 2 spaces, and every list item under `seed:` and `notAnswers:` must be indented 4 spaces.
8. Most common first. Order each seed list from the answer most players would think of to the most obscure.

Prompts for this batch:
1. id: UV-0009, family: hanover, text: "Name an off-campus spot students drive to on weekends" (scope: Towns, stores, trailheads and attractions within about an hour that students make trips to.)
```
