// filterLore.js

// Parses sections from a lore file and extracts title, aliases, tags, priority, and content
export function parseSections(text) {
  const sections = text.split(/###\s*/).filter(Boolean);

  return sections.map(section => {
    const [rawHeader, ...lines] = section.trim().split('\n');
    const [rawTitle, rawAliases] = rawHeader.split('|').map(s => s.trim().toLowerCase());
    const metadata = {};
    const contentLines = [];

    for (const line of lines) {
      const metadataMatch = line.match(/^(tags|priority):\s*(.+)$/i);
      if (metadataMatch) {
        metadata[metadataMatch[1].toLowerCase()] = metadataMatch[2].trim();
      } else {
        contentLines.push(line);
      }
    }

    const aliases = rawAliases ? rawAliases.split(',').map(a => a.trim()) : [];
    const tags = metadata.tags ? metadata.tags.split(',').map(tag => tag.trim().toLowerCase()) : [];

    return {
      title: rawTitle,
      aliases,
      tags,
      priority: metadata.priority?.toLowerCase() || 'normal',
      content: contentLines.join('\n').trim()
    };
  }).filter(section => section.title && section.content);
}
export function splitScenes(chapterContent) {
  const rawScenes = chapterContent.split(/(?:^|\n)(?=Scene \d+:?)/i).filter(Boolean);
  return rawScenes.map(scene => scene.trim());
}

// Helper: determines if a phrase is mentioned in text (case-insensitive, whole-word)
function containsReference(text, phrase) {
  if (!text || !phrase) return false;
  const pattern = new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  return pattern.test(text);
}

function getTerms(text) {
  return [...new Set((text.toLowerCase().match(/[a-z0-9][a-z0-9'-]{3,}/g) || []))]
    .filter(term => !commonTerms.has(term));
}

const commonTerms = new Set([
  'about', 'after', 'again', 'also', 'because', 'before', 'being', 'between', 'chronicle',
  'current', 'does', 'from', 'have', 'into', 'scene', 'that', 'their', 'there', 'these',
  'they', 'this', 'through', 'what', 'when', 'where', 'with', 'would', 'your'
]);

function scoreReferenceList(references, query, exactWeight) {
  return references.reduce((score, reference) => {
    return containsReference(query, reference) ? score + exactWeight : score;
  }, 0);
}

function scoreContentOverlap(content, query, weight, cap) {
  const contentText = content.toLowerCase();
  const matchedTerms = getTerms(query).filter(term => containsReference(contentText, term));
  return Math.min(matchedTerms.length * weight, cap);
}

function priorityBoost(priority, score) {
  if (score <= 0) return 0;
  if (priority === 'high') return 3;
  if (priority === 'low') return -2;
  return 0;
}

function scoreSection(section, queryParts) {
  const references = [section.title, ...section.aliases].filter(Boolean);
  const tags = section.tags || [];
  const alwaysInclude = queryParts.alwaysInclude || [];
  let score = 0;
  const reasons = [];

  if (alwaysInclude.some(reference => references.some(sectionRef => sectionRef === reference))) {
    score += 100;
    reasons.push('always include');
  }

  const userReferenceScore = scoreReferenceList(references, queryParts.userInput, 12);
  const userTagScore = scoreReferenceList(tags, queryParts.userInput, 6);
  const userContentScore = scoreContentOverlap(section.content, queryParts.userInput, 1, 6);
  if (userReferenceScore) reasons.push('player input reference');
  if (userTagScore) reasons.push('player input tag');
  if (userContentScore) reasons.push('player input content');
  score += userReferenceScore + userTagScore + userContentScore;

  const sceneReferenceScore = scoreReferenceList(references, queryParts.currentScene, 8);
  const sceneTagScore = scoreReferenceList(tags, queryParts.currentScene, 4);
  const sceneContentScore = scoreContentOverlap(section.content, queryParts.currentScene, 1, 4);
  if (sceneReferenceScore) reasons.push('scene reference');
  if (sceneTagScore) reasons.push('scene tag');
  if (sceneContentScore) reasons.push('scene content');
  score += sceneReferenceScore + sceneTagScore + sceneContentScore;

  const summaryReferenceScore = scoreReferenceList(references, queryParts.conversationSummary, 5);
  const summaryTagScore = scoreReferenceList(tags, queryParts.conversationSummary, 3);
  const summaryContentScore = scoreContentOverlap(section.content, queryParts.conversationSummary, 1, 3);
  if (summaryReferenceScore) reasons.push('summary reference');
  if (summaryTagScore) reasons.push('summary tag');
  if (summaryContentScore) reasons.push('summary content');
  score += summaryReferenceScore + summaryTagScore + summaryContentScore;

  const boost = priorityBoost(section.priority, score);
  if (boost > 0) reasons.push('high priority');
  if (boost < 0) reasons.push('low priority');
  score += boost;

  return { section, score, reasons };
}

function addCrossReferences(scoredSections, sections, minScore) {
  const selectedTitles = new Set(scoredSections.map(result => result.section.title));
  const additions = [];

  for (const result of scoredSections) {
    if (result.score < minScore) continue;

    for (const candidate of sections) {
      if (selectedTitles.has(candidate.title)) continue;

      const allRefs = [candidate.title, ...candidate.aliases];
      if (allRefs.some(ref => containsReference(result.section.content, ref))) {
        selectedTitles.add(candidate.title);
        additions.push({
          section: candidate,
          score: Math.max(minScore, Math.floor(result.score / 3)),
          reasons: [`cross-reference from ${result.section.title}`]
        });
      }
    }
  }

  return [...scoredSections, ...additions];
}

export function retrieveRelevantSections(sections, queryParts, options = {}) {
  const {
    maxSections = 5,
    minScore = 3,
    includeCrossReferences = true
  } = options;

  const normalizedQueryParts = {
    userInput: queryParts.userInput || '',
    currentScene: queryParts.currentScene || '',
    conversationSummary: queryParts.conversationSummary || '',
    alwaysInclude: (queryParts.alwaysInclude || []).map(reference => reference.toLowerCase())
  };

  let scoredSections = sections
    .map(section => scoreSection(section, normalizedQueryParts))
    .filter(result => result.score >= minScore);

  if (includeCrossReferences) {
    scoredSections = addCrossReferences(scoredSections, sections, minScore);
  }

  return scoredSections
    .sort((a, b) => b.score - a.score || a.section.title.localeCompare(b.section.title))
    .slice(0, maxSections)
    .map(({ section, score, reasons }) => ({
      title: section.title,
      content: `### ${section.title}\n${section.content}`,
      score,
      reasons
    }));
}

// Compatibility wrapper for older call sites.
export function filterRelevantSections(sections, userInput) {
  return retrieveRelevantSections(sections, { userInput }).map(result => result.content);
}

export function parseChronicleSections(text) {
  const [metaBlock, ...sectionBlocks] = text.split(/###\s*/).filter(Boolean);

  const metadata = {
    title: 'metadata',
    aliases: [],
    content: metaBlock.trim()
  };

  const sections = sectionBlocks.map(block => {
    const [rawHeader, ...lines] = block.trim().split('\n');
    const [rawTitle, rawAliases] = rawHeader.split('|').map(s => s.trim().toLowerCase());
    const aliases = rawAliases ? rawAliases.split(',').map(a => a.trim()) : [];

    return {
      title: rawTitle,
      aliases,
      content: lines.join('\n').trim()
    };
  });

  return { metadata, scenes: sections };
}
