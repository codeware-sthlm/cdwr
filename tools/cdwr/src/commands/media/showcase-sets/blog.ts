import type { ShowcaseSet } from '../showcase-manifest';

/** The walking blog showcase */
export const blog: ShowcaseSet = {
  name: 'blog',
  style:
    'Calm, bright photograph taken by a solo walker, open landscapes of coast, fells and mountains, soft clear light, gentle colours. No people anywhere in the frame, no text, no border.',
  shots: [
    {
      name: 'stock-blog-home-hero-ridgepath',
      usedBy: 'Home page hero',
      aspectRatio: '16:9',
      prompt:
        'A narrow path along a grassy mountain ridge at dawn, mist in the valleys on both sides, peaks in the distance.'
    },
    {
      name: 'stock-blog-post-frost',
      usedBy: 'Post: The first frost on the ridge',
      aspectRatio: '3:2',
      prompt:
        'A white frosted ridge in early morning, frozen grass and a faint footpath leading up towards open mountains.'
    },
    {
      name: 'stock-blog-post-nomap',
      usedBy: 'Post: What I learned from a week without a map',
      aspectRatio: '3:2',
      prompt:
        'A wooden waymark post at a fork in a trail through open moorland, the two paths vanishing into the distance.'
    },
    {
      name: 'stock-blog-post-lakeshore',
      usedBy: 'Post: Three days along the lake shore',
      aspectRatio: '3:2',
      prompt:
        'A path along a long, still lake shore, a few birches on the bank, open fells rising beyond, pale sky in the water.'
    },
    {
      name: 'stock-blog-post-boots',
      usedBy: 'Post: Choosing boots you can forget about',
      aspectRatio: '3:2',
      prompt:
        'A pair of well-worn leather walking boots on a smooth granite rock by the sea, laces loose.'
    },
    {
      name: 'stock-blog-post-drovers',
      usedBy: "Post: A morning on the old drovers' road",
      aspectRatio: '3:2',
      prompt:
        'An old cattle track between low stone walls running down towards the coast, early morning light and dew on the grass.'
    },
    {
      name: 'stock-blog-post-pack',
      usedBy: 'Post: The pack I carry, and what I leave at home',
      aspectRatio: '3:2',
      prompt:
        'The contents of a walking pack laid out neatly on a smooth coastal rock: a stove, a water bottle, a rolled jacket and a notebook.'
    },
    {
      name: 'stock-blog-post-firstnight',
      usedBy: 'Post: Walking alone: the first night',
      aspectRatio: '3:2',
      prompt:
        'A small tent pitched on a grassy headland above a calm sea at twilight, a faint glow from inside.'
    },
    {
      name: 'stock-blog-post-waterproofs',
      usedBy: 'Post: A short guide to waterproof layers',
      aspectRatio: '3:2',
      prompt:
        'A dark green rain jacket hanging from a fence post after a shower, a wide coastal meadow and the sea behind it.'
    },
    {
      name: 'stock-blog-post-forestroad',
      usedBy: 'Post: The forest road to the northern lakes',
      aspectRatio: '3:2',
      prompt:
        'A gravel road leaving a thin pine forest onto open fell, a chain of lakes and low mountains ahead.'
    },
    {
      name: 'stock-blog-post-notebook',
      usedBy: 'Post: Why I keep a notebook on the trail',
      aspectRatio: '3:2',
      prompt:
        'A small closed paper notebook with a short pencil resting on a flat stone beside a trail, blurred mountains behind.'
    },
    {
      name: 'stock-blog-post-coastalpath',
      usedBy: 'Post: Spring on the coastal path',
      aspectRatio: '3:2',
      prompt:
        'A narrow coastal path running along the edge of a low grassy cliff in early spring, a calm blue-grey sea below it and the far shore visible.'
    },
    {
      name: 'stock-blog-post-beginagain',
      usedBy: 'Post: Beginning again: a year of walking',
      aspectRatio: '3:2',
      prompt:
        'A path leading away across open hills towards distant mountains under a wide soft sky, seen from the start, no one on it.'
    }
  ]
};
