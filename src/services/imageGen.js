export function buildImagePrompt(prompt, style = '', negativePrompt = '') {
  const requestedPrompt = String(prompt || '').trim();
  const selectedStyle = String(style || '').trim();
  const avoid = String(negativePrompt || '').trim();
  const qualityGuidance = selectedStyle && selectedStyle.toLowerCase() !== 'none'
    ? `Additional visual style: ${selectedStyle}. High detail, balanced composition, crisp focus, rich lighting. Preserve the requested subject and scene.`
    : 'High detail, natural lighting, sharp focus, clean composition, faithful to the requested subject.';
  return [
    requestedPrompt,
    qualityGuidance,
    avoid ? `Avoid: ${avoid}.` : ''
  ].filter(Boolean).join('\n\n');
}

export default buildImagePrompt;
