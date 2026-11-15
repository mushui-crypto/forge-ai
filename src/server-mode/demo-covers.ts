const covers: Readonly<Record<string, string>> = {
  'cd378744-0246-42f2-ac00-73fd085ce495': 'first-project',
  'b5604562-3af6-4994-bd68-feb0675b64f8': 'old-city',
  'cbfe76c5-63ba-4ed7-b592-e74240fc4952': 'old-city',
  '32170d2a-cea8-4cb1-9aad-de7e926c4083': 'old-city',
  'a4ecb042-9e7b-44bf-8293-a5a03841dc03': 'old-city-story',
  'c8201a45-7022-4708-80d0-6208fd616065': 'old-city-story',
}

export function demoCover(id: string) {
  return Object.hasOwn(covers, id) ? `/assets/demo/${covers[id]}.webp` : undefined
}
