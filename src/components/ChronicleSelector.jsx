import { useState, useEffect } from 'react';
import { parseSections } from '../utils/filterLore';

export default function ChronicleSelector({ onSelect }) {
  const [sections, setSections] = useState([]);
  const [selectedTitle, setSelectedTitle] = useState('');

    useEffect(() => {
    async function loadChronicle() {
        const res = await fetch('/lore/chronicle.txt');
        const text = await res.text();
        const parsed = parseSections(text);

        // Remove metadata section from chapters list
        const chaptersOnly = parsed.filter(s => s.title !== 'metadata' && s.title !== 'chronicle metadata');

        setSections(chaptersOnly);

        if (chaptersOnly.length > 0) {
        setSelectedTitle(chaptersOnly[0].title);
        onSelect(chaptersOnly[0]);
        }
    }
    loadChronicle();
    }, []);

  function handleChange(e) {
    const title = e.target.value;
    setSelectedTitle(title);
    const selected = sections.find(s => s.title === title);
    if (selected) onSelect(selected);
  }

  if (sections.length <= 1) return null;

  return (
    <div className="play-chapter-control">
      <label htmlFor="chronicle-select">Chronicle source</label>
      <select
        id="chronicle-select"
        value={selectedTitle}
        onChange={handleChange}
        className="ui-select"
      >
        {sections.map(({ title }) => (
          <option key={title} value={title}>{title}</option>
        ))}
      </select>
    </div>
  );
}
