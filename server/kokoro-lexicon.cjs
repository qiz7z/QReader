const fs = require('fs')
const path = require('path')

function englishFile(dir) {
  return ['lexicon-us-en.txt', 'lexicon-gb-en.txt']
    .map(name => path.join(dir, name)).find(file => fs.existsSync(file))
}

// sherpa-onnx accepts multiple lexicons separated by commas. Keep the
// downloaded voice pack unchanged and use identical paths on CPU and GPU.
function kokoroLexicon(dir) {
  return [path.join(dir, 'lexicon-zh.txt'), englishFile(dir)].filter(Boolean).join(',')
}

let loadedFile
let vocabulary
function englishWords(file) {
  if (vocabulary && loadedFile === file) return vocabulary
  const words = new Set()
  if (file) {
    const source = fs.readFileSync(file, 'utf8')
    for (const match of source.matchAll(/^([a-z']+)[ \t]+/gim)) words.add(match[1].toLowerCase())
  }
  loadedFile = file
  vocabulary = words
  return words
}

// Older packs without an English lexicon can still spell names in Chinese.
const letterNames = '诶 比 西 迪 伊 艾弗 吉 艾尺 艾 杰 凯 艾勒 艾姆 恩 欧 皮 丘 阿尔 艾丝 提 悠 维 达不溜 艾克斯 歪 贼德'.split(' ')

function prepareKokoroText(text, dir) {
  if (!/[a-z]/i.test(text)) return text
  const words = englishWords(englishFile(dir))
  function pronounce(part) {
    const lower = part.toLowerCase()
    if (words.has(lower)) return part
    // Try two known words for compounds like Readest. Bound the search
    // so even very long strings of letters fall back in linear time.
    if (part.length <= 40 && part !== part.toUpperCase()) {
      // Prefer a balanced split (Micro + soft over Micros + oft).
      let split = 0
      for (let i = 3; i <= part.length - 3; i++) {
        if (words.has(lower.slice(0, i)) && words.has(lower.slice(i))) {
          if (Math.abs(i - part.length / 2) < Math.abs(split - part.length / 2)) split = i
        }
      }
      if (split) return part.slice(0, split) + ' ' + part.slice(split)
    }
    return [...lower].map(c => words.has(c) ? c : letterNames[c.charCodeAt(0) - 97]).join(' ')
  }
  return text.replace(/[a-z]+(?:['’][a-z]+)*/gi, raw => {
    const word = raw.replaceAll('’', "'")
    if (words.has(word.toLowerCase())) return word
    // Keep known contractions intact, then split unknown names at case
    // boundaries (QReader, OpenAI) before spelling any remaining initials.
    return word.split(/'|(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).map(pronounce).join(' ')
  })
}

module.exports = { kokoroLexicon, prepareKokoroText }
