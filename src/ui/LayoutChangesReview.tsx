import type { GraphPresentationReview } from '../core/graph-presentation-plan';
import type { GraphPresentationValue } from '../core/graph-presentation-edits';
import type { UiPropertyReview } from '../core/ui-property-plan';
import type { UiContentReview } from '../core/ui-content-plan';
import type { UiPropertyKind, UiPropertyPlatform } from '../core/ui-property-edits';
import type { MergeResolutions, MergeSource } from '../core/types';
import { PropertyChangesReview } from './PropertyChangesReview';
import { formatTransformNumber } from './format';

interface LayoutReviewProps {
  resolutions: MergeResolutions;
  disabled: boolean;
  onResolve: (identity: string, source: MergeSource) => void;
}

const platformLabels: Record<UiPropertyPlatform, string> = {
  0: 'Keyboard', 1: 'Touchscreen', 2: 'Console controller', 3: 'Mobile controller',
};
const propertyLabels: Record<UiPropertyKind, string> = {
  scale: 'Scale', 'anchor-min': 'Minimum anchor', 'anchor-max': 'Maximum anchor',
  position: 'Position offset', size: 'Size delta', pivot: 'Pivot',
};

export function TupleValueText({ values }: { values: readonly (number | null)[] }) {
  return <span className="property-vector">{values.map((value, ordinal) => <span key={ordinal}>
    <b>{['X', 'Y', 'Z'][ordinal]}</b> {value === null ? 'Not stored' : Object.is(value, -0) ? '-0' : formatTransformNumber(value)}
  </span>)}</span>;
}

function GraphPresentationValueText({ value }: { value: GraphPresentationValue }) {
  if (value === null) return <span>No attached note</span>;
  return <div>{'text' in value && <div className="property-annotation">{value.text || 'Empty note'}</div>}
    <TupleValueText values={[value.horizontal, value.vertical]} /></div>;
}

export function GraphLayoutReview({ reviews, ...props }: LayoutReviewProps & { reviews: readonly GraphPresentationReview[] }) {
  return <PropertyChangesReview {...props} items={reviews.map(review => ({ ...review,
    title: review.graphName || 'Unnamed graph',
    context: `Node ${review.nodeIdentity} · ${review.property === 'position' ? 'Position' : 'Attached note'}`,
    identity: review.graphIdentity,
  }))} heading="Graph layout changes" conflictHeading="Choose graph layout and notes" conflictRegion="Graph layout conflicts"
    description="Positions and attached notes are kept as complete properties for each existing node."
    conflictDescription="Choose one complete position or attached note for each node with competing edits."
    renderValue={value => <GraphPresentationValueText value={value} />} />;
}

export function InterfaceLayoutReview({ reviews, ...props }: LayoutReviewProps & { reviews: readonly UiPropertyReview[] }) {
  return <PropertyChangesReview {...props} items={reviews.map(review => ({ ...review,
    title: review.nodeName.trim() || `Control ${review.nodeIdentity}`,
    context: `${platformLabels[review.platform]} · ${propertyLabels[review.kind]}`,
    identity: `Control ${review.nodeIdentity}`,
  }))} heading="UI layout changes" conflictHeading="Choose UI layout values" conflictRegion="UI layout conflicts"
    description="Each edit keeps the complete property vector for one control and input platform."
    conflictDescription="Choose one complete vector for each control property with competing edits."
    renderValue={value => <TupleValueText values={value} />} />;
}

export function InterfaceContentReview({ reviews, ...props }: LayoutReviewProps & { reviews: readonly UiContentReview[] }) {
  return <PropertyChangesReview {...props} items={reviews.map(review => ({ ...review,
    title: review.nodeName.trim() || `Control ${review.nodeIdentity}`,
    context: (review.kind === 'text' ? 'Text content' : 'Font size')
      + (review.linkedControlCount ? ' · ' + review.linkedControlCount + ' linked controls' : ''),
    identity: `Control ${review.nodeIdentity}`,
  }))} heading="UI text and font changes" conflictHeading="Choose UI text and font sizes" conflictRegion="UI content conflicts"
    description="Text and font sizes are kept as complete saved values. Verified linked controls share one choice per property."
    conflictDescription="Choose one complete text or font size for each competing property, including all members of any verified linked group."
    renderValue={value => typeof value === 'number' ? <span>{value}</span>
      : <div className="property-annotation">{value || '(Empty text)'}</div>} />;
}
