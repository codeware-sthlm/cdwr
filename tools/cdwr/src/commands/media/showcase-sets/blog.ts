import type { ShowcaseSet } from '../showcase-manifest';

/** The walking blog showcase */
export const blog: ShowcaseSet = {
  name: 'blog',
  style:
    'Quiet film photograph taken by a solo walker, countryside, soft grey light, muted greens. No people anywhere in the frame, no text.',
  shots: [
    {
      name: 'blog-home-hero-ridgepath',
      usedBy: 'Home page hero',
      aspectRatio: '16:9',
      prompt:
        'A narrow path over a grassy ridge at dawn, mist in the valleys on both sides.'
    },
    {
      name: 'blog-post-frost',
      usedBy: 'Post: The first frost on the ridge',
      aspectRatio: '3:2',
      prompt:
        'A white frosted ridge in early morning, frozen grass and a faint footpath leading up.'
    },
    {
      name: 'blog-post-nomap',
      usedBy: 'Post: What I learned from a week without a map',
      aspectRatio: '3:2',
      prompt:
        'A wooden waymark post at a fork in a trail through open moorland, the two paths vanishing into the distance.'
    },
    {
      name: 'blog-post-lakeshore',
      usedBy: 'Post: Three days along the lake shore',
      aspectRatio: '3:2',
      prompt:
        'A path following a long, still lake shore, birch trees along the bank, grey water and sky.'
    },
    {
      name: 'blog-post-boots',
      usedBy: 'Post: Choosing boots you can forget about',
      aspectRatio: '3:2',
      prompt:
        'A pair of well-worn leather walking boots on a mossy stone by a path, laces loose.'
    },
    {
      name: 'blog-post-drovers',
      usedBy: "Post: A morning on the old drovers' road",
      aspectRatio: '3:2',
      prompt:
        'An old sunken cattle track between stone walls, early morning light and dew on the grass.'
    },
    {
      name: 'blog-post-pack',
      usedBy: 'Post: The pack I carry, and what I leave at home',
      aspectRatio: '3:2',
      prompt:
        'The contents of a walking pack laid out neatly on a grass bank: a stove, a water bottle, a rolled jacket and a notebook.'
    },
    {
      name: 'blog-post-firstnight',
      usedBy: 'Post: Walking alone: the first night',
      aspectRatio: '3:2',
      prompt:
        'A small tent pitched in a quiet meadow at twilight, a faint glow from inside, dark woods behind.'
    },
    {
      name: 'blog-post-waterproofs',
      usedBy: 'Post: A short guide to waterproof layers',
      aspectRatio: '3:2',
      prompt:
        'A dark green rain jacket hanging from a fence post in light rain, a wet field behind it.'
    },
    {
      name: 'blog-post-forestroad',
      usedBy: 'Post: The forest road to the northern lakes',
      aspectRatio: '3:2',
      prompt:
        'A gravel forest road running straight between tall spruces, a small lake glimpsed at the far end.'
    },
    {
      name: 'blog-post-notebook',
      usedBy: 'Post: Why I keep a notebook on the trail',
      aspectRatio: '3:2',
      prompt:
        'A small closed paper notebook with a short pencil resting on a flat stone beside a trail, blurred hills behind.'
    },
    {
      name: 'blog-post-coastalpath',
      usedBy: 'Post: Spring on the coastal path',
      aspectRatio: '3:2',
      prompt:
        'A narrow coastal path running along the edge of a low grassy cliff in early spring, a calm grey sea below it and the far shore visible.'
    },
    {
      name: 'blog-post-beginagain',
      usedBy: 'Post: Beginning again: a year of walking',
      aspectRatio: '3:2',
      prompt:
        'A path leading away across open hills under a wide soft sky, seen from the start, no one on it.'
    }
  ]
};
