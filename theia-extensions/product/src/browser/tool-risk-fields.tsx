import * as React from '@theia/core/shared/react';
import { AccessCategory } from '../common/tool-policy';
import { RiskFloors, RiskLevel, riskLevels } from '../common/tool-risk';
export function ToolRiskFields({ categories, floors, inherited, overrides, disabled, onChange }: {
    categories: AccessCategory[]; floors?: RiskFloors; inherited?: RiskFloors; overrides?: RiskFloors; disabled?: boolean; onChange: (floors: RiskFloors) => void;
}): React.ReactElement {
    categories = categories.filter(category => category.riskAssessment);
    if (!categories.length) return <></>;
    return <><h3>Minimum risk</h3><p className="tool-muted">The final risk is the higher of this policy minimum and the local model assessment. Risk does not grant permission to execute.</p>{categories.map(category => <label className="tool-policy-rule" key={category.id}><span>{category.label}{inherited && <small className="tool-policy-hint">{Object.prototype.hasOwnProperty.call(overrides || {}, category.id) || (floors?.[category.id] || category.defaultMinimumRisk || 'low') !== (inherited[category.id] || category.defaultMinimumRisk || 'low') ? `Project override · IDE default: ${inherited[category.id] || category.defaultMinimumRisk || 'low'}` : 'Inherited from IDE'}</small>}</span><select aria-label={`Minimum risk: ${category.id}`} disabled={disabled} value={floors?.[category.id] || category.defaultMinimumRisk || 'low'} onChange={event => onChange({ ...floors, [category.id]: event.currentTarget.value as RiskLevel })}>{riskLevels.map(level => <option value={level} key={level}>{level[0].toUpperCase() + level.slice(1)}</option>)}</select></label>)}</>;
}
