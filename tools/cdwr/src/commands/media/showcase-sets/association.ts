import type { ShowcaseSet } from '../showcase-manifest';

/** Ljungtäppans samfällighetsförening, the association showcase */
export const association: ShowcaseSet = {
  name: 'association',
  style:
    'Bright everyday photograph of a friendly Swedish small-house neighbourhood, clear daylight, fresh colours, blue sky. A neighbour or two may appear small or from behind, never recognisable. No house numbers, plates or signs.',
  shots: [
    {
      name: 'assoc-home-hero-gravelroad',
      usedBy: 'Home page hero',
      aspectRatio: '16:9',
      prompt:
        'A gravel road between wooden houses with gardens, lamp posts along one side, no cars.'
    },
    {
      name: 'assoc-about-roads',
      usedBy: 'About page, roads and paths row',
      aspectRatio: '3:2',
      prompt:
        'A narrow paved footpath between hedges and fences in a small-house area, a ditch along one edge.'
    },
    {
      name: 'assoc-about-playground',
      usedBy: 'About page, playground row',
      aspectRatio: '3:2',
      prompt:
        'A small neighbourhood playground with a swing set and a sandbox on a lawn, empty, houses in the background.'
    },
    {
      name: 'assoc-about-lighting',
      usedBy: 'About page, lighting row',
      aspectRatio: '3:2',
      prompt:
        'A row of street lamps along a residential road on a clear evening, lit, a glow in the sky, wooden houses with lit windows behind.'
    },
    {
      name: 'assoc-about-water',
      usedBy: 'About page, water row',
      aspectRatio: '3:2',
      prompt:
        'A green metal water main cabinet and a cast-iron valve cover set into a gravel verge.'
    },
    {
      name: 'assoc-notice-playground',
      usedBy: 'Notice: Städdag på lekplatsen',
      aspectRatio: '3:2',
      prompt:
        'A rake, a wheelbarrow and a broom leaning against a playground fence on a spring day, no people.'
    },
    {
      name: 'assoc-notice-watervalve',
      usedBy: 'Notice: Vattnet stängs av en förmiddag',
      aspectRatio: '3:2',
      prompt:
        'An open water valve pit in a gravel road with a wrench lying beside it and orange traffic cones around it.'
    },
    {
      name: 'assoc-notice-bins',
      usedBy: 'Notice: Nya tider för sophämtningen',
      aspectRatio: '3:2',
      prompt:
        'A row of plain green wheeled waste bins standing at the edge of a residential road in early morning.'
    },
    {
      name: 'assoc-notice-pathlights',
      usedBy: 'Notice: Ny belysning längs gångvägen',
      aspectRatio: '3:2',
      prompt:
        'A new low lamp post beside a footpath between gardens, lit on a clear evening, warm light in the windows behind.'
    },
    {
      name: 'assoc-notice-snowplough',
      usedBy: 'Notice: Så fungerar snöröjningen',
      aspectRatio: '3:2',
      prompt:
        'A residential road half cleared by a snowplough on a sunny winter day, banks of white snow along the sides, blue sky, no cars.'
    },
    {
      name: 'assoc-notice-guestparking',
      usedBy: 'Notice: Gästparkeringen målas om',
      aspectRatio: '3:2',
      prompt:
        'An empty gravel and asphalt parking area with fresh white lines being painted, a paint roller on the ground.'
    }
  ]
};
