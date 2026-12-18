import type { DocLine, DocSection } from '../../lib/renovation/api';
import type { PackageKind } from '../../lib/renovation/renovationPackagesApi';

export const isPricedLine = (line: Pick<DocLine, 'kind'>): boolean => line.kind === 'ITEM' || line.kind === 'CHILD';

export function savableSections(sections: DocSection[]): DocSection[] {
  return sections
    .map((section) => ({ ...section, lines: section.lines.filter((line) => isPricedLine(line) && line.itemCode && !line.omittedByVoId && !line.soItemCancelled) }))
    .filter((section) => section.lines.length > 0);
}

export function packageSectionsToSave(sections: DocSection[], ticked: Record<string, boolean>, kind: PackageKind): DocSection[] {
  const keptSections = sections.map((section, sectionIndex) => ({
    heading: kind === 'KIT' ? '' : section.heading, bandColor: null, lumpSumSen: null, pageBreakBefore: false,
    lines: section.lines
      .filter((_, lineIndex) => ticked[`${sectionIndex}_${lineIndex}`])
      .map((line) => ({ ...line, id: undefined, parentId: undefined, soItemId: null, kind: line.kind === 'CHILD' ? 'ITEM' as const : line.kind })),
  })).filter((section) => section.lines.length > 0);
  if (kind !== 'KIT' || keptSections.length === 0) return keptSections;
  return [{ ...keptSections[0], lines: keptSections.flatMap((section) => section.lines) }];
}
