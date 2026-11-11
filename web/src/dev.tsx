// Development preview: the real screen with sample data, no Anki needed.
// `?theme=dark` previews Anki's night mode.
import { mount } from './main'
import { createSampleApi } from './sample'

if (new URLSearchParams(window.location.search).get('theme') === 'dark') {
  document.documentElement.classList.add('night-mode')
  document.body.classList.add('nightMode')
}
mount(createSampleApi())
