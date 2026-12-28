import type { CustomerStory } from "./types";

/** English customer stories, newest first. Same publishing rule as the Hebrew file:
 *  evidence only. */
const stories: CustomerStory[] = [
  {
    slug: "maya-akerman-sebbag",
    locale: "en",
    customerName: "Maya Akerman Sebbag",
    customerRole: "CEO of Evolve and owner of Career & More",
    customerType: "business-owner",
    headline: "“They simply took it all in, learned, and freed me from so many things”",
    summary:
      "Maya Akerman Sebbag handed Ankora operations, finance and administration. In a LinkedIn post, she describes what she was looking for and what it saved her.",
    keyFacts: [
      { label: "Who", value: "Business owner, HR and marketing strategist" },
      { label: "Starting point", value: "“When I no longer know when, where, why or how much”" },
      { label: "What moved to Ankora", value: "Operations, finance and administration, including meeting coordination" },
      { label: "The result", value: "Saved “quite a bit of time and money”" },
    ],
    // Translated from Maya's public Hebrew LinkedIn post of 28.12.2026.
    quote: {
      text: "Some people simply know how to take things off your mind. And some of them do it really well.",
      attribution: "Maya Akerman Sebbag, on LinkedIn (translated from Hebrew)",
    },
    sections: [
      {
        kind: "context",
        body: [
          "Maya Akerman Sebbag is the CEO of Evolve and the owner of Career & More. She builds personal brands for executives, with a background in HR and marketing.",
          "She met Ankora at a busy moment:",
          {
            quote: {
              text: "A few months ago, with perfect timing... when I no longer know when, where, why or how much...",
              attribution: "Maya Akerman Sebbag, on LinkedIn",
            },
          },
        ],
      },
      {
        kind: "problem",
        title: "What she was looking for",
        body: [
          "Maya writes that what caught her was Ankora's understanding of what business owners need, and above all what she needs: someone who holds a matter until it is closed.",
          {
            quote: {
              text: "It's not just that someone will carry out a task for you. It's that someone will take responsibility for it, know your business, understand what matters to you and make sure things happen. All the way to the end.",
              attribution: "Maya Akerman Sebbag, on LinkedIn",
            },
          },
        ],
      },
      {
        kind: "ankora-approach",
        title: "What Ankora took on",
        body: [
          "Operations, finance and administration. Coordinating meetings is only one part of it:",
          {
            quote: {
              text: "They don't just coordinate meetings, they take all the small points (and the big ones if needed..) and simply close everything!",
              attribution: "Maya Akerman Sebbag, on LinkedIn",
            },
          },
        ],
      },
      {
        kind: "how-the-work-is-managed",
        title: "How it looks from her side",
        body: [
          "Maya describes a combination of people she works with and technology that runs in the background:",
          {
            quote: {
              text: "On one side, technology and smart processes that make it possible to work faster, more accurately and more efficiently. On the other, people who are at the front, know the customers and know how to give the human, personal response.",
              attribution: "Maya Akerman Sebbag, on LinkedIn",
            },
          },
        ],
      },
      {
        kind: "outcome",
        body: [
          "According to Maya, Ankora saved her quite a bit of time and money. She is also frank about what kind of customer she is:",
          {
            quote: {
              text: "I'm not easy, I'm not the most available, and I really, really hate explaining what I need... hahaha, and they simply took it all in, learned, and freed me from so many things.",
              attribution: "Maya Akerman Sebbag, on LinkedIn",
            },
          },
        ],
      },
      {
        kind: "in-their-words",
        title: "In Maya's words",
        body: [
          {
            quote: {
              text: "In short, if you are business owners who feel that too many things demand your attention, it's worth getting to know Ankora Israel.",
              attribution: "Maya Akerman Sebbag, on LinkedIn",
            },
          },
        ],
      },
    ],
    image: {
      src: "/customer-stories/maya-akerman-sebbag.jpg",
      alt: "Maya Akerman Sebbag, CEO of Evolve and owner of Career & More",
    },
    areasManaged: ["business-operations", "administration", "coordination"],
    outcomes: ["time-saved", "reduced-operational-load", "end-to-end-ownership"],
    independentEvidence: {
      url: "https://www.linkedin.com/feed/update/urn:li:activity:7543226233778495488/",
      label: "Maya Akerman Sebbag's post on LinkedIn (Hebrew)",
      type: "LinkedIn",
      lead: "Maya wrote about this herself.",
      note: "Published by Maya on her own channel, outside Ankora's site. The story above is Ankora's own account; the quotes in it are translated from her post.",
    },
    relatedSolutions: [
      "/solutions/founders",
      "/how-it-works",
      "/ankora-vs-personal-assistant",
      "/ankora-vs-ai-assistants",
    ],
    publishedDate: "2026-12-28",
  },
  {
    slug: "grantor",
    locale: "en",
    customerName: "Nadav Dadon",
    customerRole: "Founder & CEO",
    customerCompany: "Grantor",
    customerCompanyUrl: "https://www.grantor.co.il",
    customerType: "company",
    headline: "Set a task, and know it won't get away",
    summary:
      "How Nadav handed Ankora his calendar, collections and day-to-day follow-up, and freed up time for clients and grant applications.",
    keyFacts: [
      { label: "Field", value: "Business consulting and grant writing for technology and innovation companies" },
      { label: "Team", value: "About five people" },
      { label: "Operations before Ankora", value: "Three attempts with different people that did not last" },
      {
        label: "What moved to Ankora",
        value: "Calendar, email, collections, price quotes, team operations and an outreach campaign",
      },
      {
        label: "The result",
        value:
          "A protected calendar, a fixed collections round twice a week, price quotes that go out on time and 22 meetings from the outreach campaign",
      },
      { label: "With Ankora since", value: "July 2026" },
    ],
    quote: {
      text: "I set a task, and I know it won't get away. It doesn't disappear.",
      attribution: "Nadav Dadon, Founder & CEO, Grantor",
    },
    // areasManaged is intentionally omitted for this story.
    sections: [
      {
        kind: "context",
        body: [
          "Grantor makes funding accessible to startups and organizations, mainly through government grants. The team writes applications, submits them and stays with its clients after they win, through the reporting to the Israel Innovation Authority.",
          "Nadav leads the company, and at the same time writes applications himself and meets clients. In submission periods several files close in the same week, and every hour of focus counts.",
        ],
      },
      {
        kind: "problem",
        title: "The challenge: everything goes through one person",
        body: [
          "Around every grant application there is a lot of work that is not writing. Meetings have to be scheduled, a price quote prepared, the agreement signed, an invoice issued, the payment followed up, and a reminder sent again when needed.",
          "For Nadav, all of these landed on the same desk, along with questions from the team, emails and personal matters. The calendar filled up fast, and a task that was not written down got lost.",
          "The difficulty was not one big task. It was the need to remember all of them, and to check each time what had happened with them.",
        ],
      },
      {
        kind: "why-alternatives-fell-short",
        title: "Why not hire another assistant",
        body: [
          "Nadav had already tried. Before Ankora, three people had been in the role. One was not available enough, and with two others it did not work out. That experience left three requirements:",
          {
            list: [
              { term: "Availability", text: "Someone who answers, and gives an update even when the work is not finished yet." },
              { term: "Ownership", text: "Nadav wanted to hand over a whole area, such as collections, and not split up tasks and check them one by one." },
              { term: "Representation", text: "Whoever contacts a Grantor client represents Nadav himself." },
            ],
          },
          {
            quote: {
              text: "One of my fears is that in the end this is really my face. It's very important to me to feel comfortable.",
              attribution: "Nadav Dadon, Founder & CEO, Grantor",
            },
          },
        ],
      },
      {
        kind: "how-the-work-is-managed",
        title: "How the work is managed",
        body: [
          "Nadav sends a WhatsApp message or a voice note when something comes to mind, at any hour. Ankora turns it into a task and handles it during working hours. That way he does not need to remember it, or wait for the right moment.",
          "Open questions are closed in a short, regular meeting. On small expenses Ankora decides on its own, and on larger amounts the decision is Nadav's. Clients, professional content and prices always stay with him.",
          {
            quote: {
              text: "Just make a decision. I trust your judgment, and it's all fine.",
              attribution: "Nadav Dadon, Founder & CEO, Grantor",
            },
          },
        ],
      },
      {
        kind: "outcome",
        title: "The result",
        body: [
          "The first change was in the calendar. Someone guards it, and not every meeting request gets in. Nadav says there were many times when this \"really saved my life\". In the middle of the day a break is kept for him, even in busy periods.",
          {
            quote: {
              text: "Those two hours at midday, I never in my life had anything like that. And somehow the world keeps on living.",
              attribution: "Nadav Dadon, Founder & CEO, Grantor",
            },
          },
          "The second change was in collections. Nadav says that in the past he did not give it enough focus. Today there is a fixed collections round twice a week: every open debt is checked, and reminders go out with determination and sensitivity. Nadav steps in only when he is needed.",
          {
            quote: {
              text: "I would never in my life have dared to send a reminder day after day after day. It's perfect.",
              attribution: "Nadav Dadon, Founder & CEO, Grantor",
            },
          },
          "Price quotes do not wait either. Nadav sends a short message with the details, Ankora prepares the quote, and he approves it. The quotes go out when Nadav asked for them to, and from there Ankora keeps following up until they are signed.",
          "The third change was with clients. What began as a concern turned into compliments from clients and partners, and Nadav treats his operations manager as part of the team.",
          "Once the day-to-day settled, there was room for growth too. In November, Ankora started running an outreach campaign for Grantor. About 40% of the companies replied, and 22 meetings were booked. The replies also helped Nadav refine who to approach next.",
        ],
      },
      {
        kind: "in-their-words",
        title: "In Nadav's words",
        body: [
          {
            quote: {
              text: "It really helps me that there is someone making sure nobody gets into my schedule. It's very significant.",
              attribution: "Nadav Dadon, Founder & CEO, Grantor",
            },
          },
          {
            quote: {
              text: "I was very happy that clients and partners were so complimentary. It had a very positive effect on my work, and it's great to hear that it works the way it should.",
              attribution: "Nadav Dadon, Founder & CEO, Grantor",
            },
          },
        ],
      },
    ],
    image: {
      src: "/customer-stories/nadav-dadon.jpg",
      alt: "Nadav Dadon, Founder & CEO, Grantor",
    },
    outcomes: ["less-to-remember", "protected-calendar", "end-to-end-ownership", "active-outreach"],
    relatedSolutions: ["/solutions/founders", "/solutions/companies", "/ankora-vs-personal-assistant", "/how-it-works"],
    publishedDate: "2026-12-22",
  },
  {
    slug: "rimed",
    locale: "en",
    customerName: "Joseph (Yossi) Adlin",
    customerRole: "President & CEO",
    customerCompany: "Rimed",
    customerCompanyUrl: "https://www.rimed.com",
    customerType: "company",
    headline: "A customer calls a US number, and the CEO answers from anywhere in the world",
    summary:
      "Rimed, an Israeli medical device manufacturer, handed Ankora its US phone line and call answering, along with other things that have to happen and the CEO has no time for.",
    keyFacts: [
      { label: "The company", value: "Rimed, developing and manufacturing medical devices since 1982" },
      { label: "Where it operates", value: "Israel, the US and distributors around the world" },
      { label: "Before Ankora", value: "An answering machine on the US line" },
      { label: "The result", value: "A person answers in the US, and the CEO has a US line he answers from anywhere in the world" },
      { label: "Time to live answering", value: "About a month from the start of the work" },
      { label: "With Ankora since", value: "September 2026" },
    ],
    sections: [
      {
        kind: "context",
        body: [
          "Rimed sells medical devices to hospitals and clinics. Management sits in Ra'anana, Israel, and some of its customers are in the US, at least seven hours away on the clock.",
          {
            quote: {
              text: "Rimed has been developing and manufacturing medical devices since 1982. As the company's president and CEO, I am involved in many areas at once, in Israel and around the world.",
              attribution: "Joseph (Yossi) Adlin, President & CEO, Rimed",
            },
          },
        ],
      },
      {
        kind: "problem",
        title: "The challenge: being available in the US, from Israel",
        body: [
          "A US customer who called Rimed reached an answering machine. Anyone who left no message, or left only a phone number and did not pick up when Rimed called back, could be lost.",
          "The other direction needed a solution too: Yossi wanted a US number that customers could call and that he could answer from anywhere in the world.",
          {
            quote: {
              text: "I wanted to be available to our American customers through a local US line, no matter where I am, and for everyone who calls Rimed USA to be answered by a person. We tried to solve this for a long time and did not succeed. Ankora simply solved it.",
              attribution: "Joseph (Yossi) Adlin, President & CEO, Rimed",
            },
          },
        ],
      },
      {
        kind: "ankora-approach",
        title: "What Ankora owns",
        body: [
          "Yossi defines what he needs, and Ankora takes it from research until it works:",
          {
            list: [
              { term: "Live answering in the US", text: "Choosing the vendor, moving the existing number, the call script and test calls." },
              { term: "A US line for the CEO", text: "Comparing solutions, ordering, setting up the phone and testing in the US and in Israel." },
              { term: "Distributors worldwide", text: "Finding the right contacts at distributors." },
              { term: "US sales manager", text: "Mapping candidates, outreach and first-round screening." },
              { term: "Travel", text: "Helping to coordinate customer meetings and travel arrangements such as hotels." },
            ],
          },
          {
            quote: {
              text: "Ankora also helped us move the business forward: it found contacts at distributors around the world, and did the first-round screening of candidates to run sales in the US.",
              attribution: "Joseph (Yossi) Adlin, President & CEO, Rimed",
            },
          },
        ],
      },
      {
        kind: "how-the-work-is-managed",
        title: "How the work is managed",
        body: [
          "Once a week Yossi gets a short summary: what was done and how long it took. He can see where things stand at any time.",
          "The decisions stay with him. Ankora checks, screens and recommends, and Yossi chooses. In the search for a sales manager, for example, he got a written summary of every first interview and decided who to move forward with.",
        ],
      },
      {
        kind: "outcome",
        title: "The result",
        body: [
          "Anyone who calls Rimed USA today speaks with a person, and their details reach the company. A customer who calls Yossi's US number reaches him directly.",
          {
            quote: {
              text: "Today a customer in the US calls an American number, and I answer from anywhere in the world. We have business continuity with our customers, it is easy for them to reach us, and we give them better technical and business service.",
              attribution: "Joseph (Yossi) Adlin, President & CEO, Rimed",
            },
          },
          "Travel looks different too:",
          {
            quote: {
              text: "Before that, I had to coordinate all the small details of every trip myself. Ahead of my last trip to New York, Ankora helped coordinate customer meetings and the travel arrangements, such as hotels. It made things much easier for me, and I could focus on planning the trip itself.",
              attribution: "Joseph (Yossi) Adlin, President & CEO, Rimed",
            },
          },
        ],
      },
      {
        kind: "in-their-words",
        title: "In Yossi's words",
        body: [
          {
            quote: {
              text: "If a fellow CEO asked me, I would tell him that Ankora is the back office that solves the things that have to happen in the business, and that I simply have no time for.",
              attribution: "Joseph (Yossi) Adlin, President & CEO, Rimed",
            },
          },
        ],
      },
    ],
    image: {
      src: "/customer-stories/yossi-adlin.jpg",
      alt: "Joseph (Yossi) Adlin, President & CEO, Rimed",
    },
    areasManaged: ["business-operations", "vendors", "travel", "coordination"],
    outcomes: ["reduced-operational-load", "end-to-end-ownership"],
    relatedSolutions: ["/solutions/companies", "/solutions/executives", "/how-it-works"],
    publishedDate: "2026-12-22",
  },
  {
    slug: "metisops",
    locale: "en",
    customerName: "Ohad Rabinovitz",
    customerRole: "Founder & CEO",
    customerCompany: "MetisOps",
    customerCompanyUrl: "https://www.metis-ops.com",
    customerType: "company",
    headline: "118 tailored outreach messages, a 49% reply rate and 26 meetings in three weeks",
    summary:
      "How MetisOps, an end-to-end drone integrator, handed Ankora its outreach to drone companies and nonprofits, and arrived at the UVID conference with 14 meetings booked.",
    keyFacts: [
      { label: "What was handed over", value: "Research, copy, sending and follow-up by email and LinkedIn, from the CEO's own accounts" },
      { label: "Scope", value: "118 companies and organizations, in English and Hebrew" },
      { label: "The target", value: "10 to 15 replies" },
      { label: "The result", value: "58 replied (49%), 40 positive replies, 26 meetings" },
      { label: "At UVID", value: "14 meetings, all from Ankora's outreach" },
      { label: "Hours of work", value: "29, a little over an hour per meeting" },
      { label: "With Ankora since", value: "October 2026" },
    ],
    quote: {
      text: "I recommend Ankora to anyone looking for a partner to help grow their business. One that takes from them the knowledge of what needs to be done, and simply makes it happen.",
      attribution: "Ohad Rabinovitz, Founder & CEO, MetisOps",
    },
    sections: [
      {
        kind: "context",
        body: [
          "MetisOps is an end-to-end integrator for the drone industry: a professional school for operators and integrators, flight testing, ongoing regulatory support and custom builds. The team comes from Israel's special forces and UAV units.",
          "In October 2026, founder and CEO Ohad Rabinovitz handed Ankora two outreach campaigns: one to Israel's drone companies, and one to veterans' nonprofits and tech communities. His target: 10 to 15 replies.",
          {
            quote: {
              text: "I asked for 10 to 15 replies. Before we even started reaching out to the drone companies, we were already at the numbers I asked for.",
              attribution: "Ohad Rabinovitz, Founder & CEO, MetisOps",
            },
          },
        ],
      },
      {
        kind: "problem",
        title: "The challenge: an important project with no time for it",
        body: [
          "Ohad knew outreach mattered a great deal for MetisOps' growth, and he knew exactly who he wanted to reach. What was missing was time.",
          {
            quote: {
              text: "Without Ankora, this would have been one more very important project that never happens, because there is no time for it.",
              attribution: "Ohad Rabinovitz, Founder & CEO, MetisOps",
            },
          },
        ],
      },
      {
        kind: "how-the-work-is-managed",
        title: "How the work ran",
        body: [
          "Before each wave, Ohad got two or three samples to approve. Once he approved, the messages went out from his own email and LinkedIn, in his name. Everyone who replied went straight to him, and the conversation stayed with him.",
          {
            quote: {
              text: "I got two or three samples to approve, sent my comments, and from there it went out to the whole list from my email. The conversation with whoever replied stayed with me.",
              attribution: "Ohad Rabinovitz, Founder & CEO, MetisOps",
            },
          },
          {
            quote: {
              text: "The emails were excellently written. They quickly understood that the goal is a meeting, not a list of services, and that we approach as a partner, not a competitor.",
              attribution: "Ohad Rabinovitz, Founder & CEO, MetisOps",
            },
          },
        ],
      },
      {
        kind: "outcome",
        title: "The result",
        body: [
          "In three weeks, tailored outreach went to 118 companies and organizations. 58 replied, 40 of them positively, and 26 meetings were booked: 14 with drone companies and 12 with nonprofits. The whole effort took 29 hours.",
          {
            quote: {
              text: "I arrived at UVID with 14 meetings booked in advance.",
              attribution: "Ohad Rabinovitz, Founder & CEO, MetisOps",
            },
          },
          {
            quote: {
              text: "The full ownership, the deep understanding and the experience with campaigns like these. And above all, the results, which went far beyond expectations.",
              attribution: "Ohad Rabinovitz, on what surprised him about working with Ankora",
            },
          },
        ],
      },
      {
        kind: "in-their-words",
        title: "In Ohad's words",
        body: [
          {
            quote: {
              text: "100/100 service. I said it would work, and it worked better than I expected.",
              attribution: "Ohad Rabinovitz, Founder & CEO, MetisOps",
            },
          },
        ],
      },
    ],
    image: {
      src: "/customer-stories/ohad-rabinovitz.jpg",
      alt: "Ohad Rabinovitz, Founder & CEO, MetisOps",
    },
    areasManaged: ["coordination", "follow-up"],
    outcomes: ["time-saved", "end-to-end-ownership", "faster-execution"],
    relatedSolutions: ["/solutions/companies", "/solutions/founders", "/how-it-works"],
    publishedDate: "2026-12-21",
  },
  {
    slug: "nux",
    locale: "en",
    customerName: "Oren Rubin",
    customerRole: "Founder & CEO",
    customerCompany: "NUX",
    customerCompanyUrl: "https://nux.ai",
    customerType: "company",
    headline: "Operations in Israel and the US, and 15% more capacity for every manager",
    summary:
      "How NUX, a US-Israeli company, handed Ankora its operations in both countries and gave its team back time for the product and the market.",
    keyFacts: [
      { label: "Employees", value: "About ten, roughly 30% in the US and the rest in Israel" },
      { label: "Companies", value: "A US company and an Israeli subsidiary" },
      { label: "Time difference between CEO and office", value: "Ten hours, Seattle and Ramat Gan" },
      { label: "Operations before Ankora", value: "About half a position, spread across several people" },
      { label: "The result", value: "On average 15% more capacity for every manager" },
      { label: "With Ankora since", value: "October 2026" },
    ],
    quote: {
      text: "Ankora gives me peace of mind and lets me focus on developing the market, the product and the company, while it makes sure all of the day-to-day operations are handled professionally, so I can sleep well at night.",
      attribution: "Oren Rubin, Founder & CEO, NUX",
    },
    sections: [
      {
        kind: "context",
        body: [
          "NUX is a US-Israeli company building a platform that turns work processes built with AI into processes that run the same way every time, so business teams can put them into real use and IT can approve them.",
          "Oren Rubin, NUX's founder and CEO, runs the company from Seattle. The office and the team are in Ramat Gan. NUX has about ten employees, roughly 30% in the US and the rest in Israel.",
          "With a US company, an Israeli company and accountants in both countries, day-to-day operations took a lot of manual work: vendor payments, invoices, payroll, office orders. And from ten hours away, it is hard to manage all of it. Since October 2026, Ankora has run NUX's operations in both countries.",
          "Before Ankora, operations took about half a position, spread across several people on the team. The hours were hard to count precisely, but the cost was clear: both the time itself and the attention of people who had to deal with payments, invoices and the office instead of moving the company forward.",
        ],
      },
      {
        kind: "problem",
        title: "The challenge: two worlds at once",
        body: [
          "NUX is at the stage where all of its attention needs to be on the product and on understanding what the market needs. But a company operating in both Israel and the US also has to run day-to-day operations in both countries.",
          "That means payments and invoices that have to be assigned to the right company, payroll with the accountants in Israel, and reporting and regulation with authorities in both countries. Each of these takes time, attention and professional knowledge suited to tech companies. In practice, the work with all the outside parties fell on the managers and founders, and took time they needed for building the company.",
          "One example: NUX was registered for monthly filing with the Washington State Department of Revenue, even without activity that creates a tax liability in the state. A missed filing puts the company out of compliance, so every month required work that gave the company no value beyond compliance. Ankora worked with NUX to fix this: all 2026 filings were submitted, and in October 2026 the department approved moving the account to a status that does not require ongoing filing. Instead of managing the process every month, we removed it entirely.",
          "And the problem every company knows: missing invoices, especially for credit card charges spread across several people. Managers and employees do not have the time or the discipline to track and file every invoice, and without a proper invoice the company is not compliant, and in Israel it also does not get back the VAT it paid.",
        ],
      },
      {
        kind: "why-alternatives-fell-short",
        title: "Why not hire an operations person",
        body: [
          "The first solution tech companies think of is hiring an office manager or an operations person. Oren considered it and saw three problems:",
          {
            list: [
              {
                term: "Responsibility stays at the top",
                text: "Even with an in-house employee, the CEO and senior managers are still the ones who have to make sure things happen.",
              },
              {
                term: "Learning curve",
                text: "An in-house operations person does not necessarily know what is specific to tech companies: employee options, working with vendors, accountants and tax advisors in two countries.",
              },
              {
                term: "Scope",
                text: "A small company does not need a high-percentage position for operations. It needs a flexible solution that gives more capacity when it is busy and less when it is quiet.",
              },
            ],
          },
          "Ankora answered all three: it holds responsibility all the way, comes with experience in high-tech and startups and does not need to be taught, and the scope of work grows and shrinks as needed. Instead of learning every topic from scratch, NUX relies on someone who already knows the processes, knows what to check, and can save it mistakes and time.",
          "Financially too, according to Oren, the cost comes out 30% to 50% lower than hiring an in-house operations person in high-tech.",
        ],
      },
      {
        kind: "ankora-approach",
        title: "What Ankora owns",
        body: [
          "Ankora today owns ten areas of NUX's operations, in both countries, each on a fixed rhythm.",
          {
            list: [
              { term: "Payroll", text: "The monthly payroll sheet goes to the accountants on the 1st, and payslips are checked against it before salaries are paid." },
              { term: "Vendor payments and invoices", text: "The Israeli company's vendors are paid twice a month, on the 10th and the 25th, from one organized file." },
              { term: "Separation between the companies", text: "Every invoice and payment is assigned to the right company, US or Israeli, and reaches the right accountants." },
              { term: "Receipts and expenses", text: "Every charge gets a filed receipt, and the month closes by the 5th of the following month." },
              { term: "Company cards", text: "Ongoing tracking of charges and limits, and a balance check before every large withdrawal, so no payment fails." },
              { term: "Employees", text: "Onboarding new employees, including pension and payroll documents, and employee gifts according to a fixed policy." },
              { term: "Office", text: "Running the Ramat Gan office with the building management company, cleaning and the ongoing bills, and kitchen orders every two weeks." },
              { term: "Purchasing and equipment", text: "Every purchase goes through Ankora, so the invoice arrives right away and the equipment is recorded in inventory." },
              { term: "US filings and audit", text: "An annual calendar of US tax filings, and coordinating the audit with the accountants." },
              { term: "The shared mailbox", text: "Going through the mailbox every morning, Sunday to Thursday, and handling every request by urgency." },
            ],
          },
          {
            quote: {
              text: "I don't hand them tasks, I hand them topics. They take full ownership of a topic, know how to develop it, make sure it gets done, and update me at every decision point that comes up.",
              attribution: "Oren Rubin, Founder & CEO, NUX",
            },
          },
        ],
      },
      {
        kind: "how-the-work-is-managed",
        title: "How the work is managed",
        body: [
          "Once a week Ankora and Oren meet for half an hour. Ankora comes with the list of topics that need his decision and presents options for each. Oren chooses, and from there Ankora carries the task through to the end. Everything else never reaches him.",
          {
            quote: {
              text: "One of the things I love about working with Ankora is that we have a short, focused meeting once a week, where Ankora comes with the list of things that need my attention, presents options, I choose, and at that moment the task is fully carried out by Ankora.",
              attribution: "Oren Rubin, Founder & CEO, NUX",
            },
          },
          "Every week, in the same meeting, Ankora also asks Oren what is on his mind this week, not only what needs his decision.",
          {
            quote: {
              text: "Another thing that surprised me is a question Ankora asked me: Oren, what's bothering you? What's sitting in the back of your mind this week? Then I share topics I didn't think Ankora could help me with, and for a large part of them I found that it can. That takes away the mental load every founder and CEO carries.",
              attribution: "Oren Rubin, Founder & CEO, NUX",
            },
          },
        ],
      },
      {
        kind: "outcome",
        title: "The result",
        body: [
          "The NUX team went back to what matters: the product and the market.",
          {
            quote: {
              text: "The time the team saves on operations work and paperwork adds on average 15% more capacity for every manager in the organization, which lets us move the company and the product forward faster.",
              attribution: "Oren Rubin, Founder & CEO, NUX",
            },
          },
          "One example of the change is invoices. Before Ankora, at the end of every quarter the team spent hours finding and completing missing invoices. Today it is an ongoing process: close to every charge, Ankora makes sure to get the receipt and passes it to the bookkeeping in an orderly way. The month closes by the 5th of the following month, and no one at NUX deals with it anymore.",
          {
            quote: {
              text: "What used to be a problem, or a penalty, once a quarter has become a nice surprise of ongoing VAT refunds.",
              attribution: "Oren Rubin, Founder & CEO, NUX",
            },
          },
        ],
      },
      {
        kind: "in-their-words",
        title: "In Oren's words",
        body: [
          "When we asked Oren what he would tell another founder about Ankora in two sentences, this was his answer:",
          {
            quote: {
              text: "Ankora gives time and peace of mind to managers and entrepreneurs in growth companies. Ankora is the operations partner that lets me focus on building my business without worrying about operations.",
              attribution: "Oren Rubin, Founder & CEO, NUX",
            },
          },
        ],
      },
    ],
    image: {
      src: "/customer-stories/oren-rubin.jpg",
      alt: "Oren Rubin, Founder & CEO of NUX",
    },
    areasManaged: ["business-operations", "vendors", "administration", "bureaucracy", "follow-up"],
    outcomes: ["time-saved", "reduced-operational-load", "end-to-end-ownership"],
    relatedSolutions: ["/solutions/companies", "/solutions/founders", "/how-it-works", "/personal-operations-management"],
    publishedDate: "2026-12-10",
  },
  {
    slug: "gilad-komorov",
    locale: "en",
    customerName: "Gilad Komorov",
    customerRole: "3X CRO | Revenue Architect | GTM Advisor",
    customerType: "executive",
    headline: "Transferring responsibility - not just tasks",
    summary: "How Gilad reduced his operational load and reclaimed time for high-value work.",
    sections: [
      {
        kind: "context",
        body: [
          "Gilad Komorov helps companies build their revenue engine - a role where his value sits in strategic work with leadership and sales teams, not in the operational running that surrounds it.",
        ],
      },
      {
        kind: "problem",
        body: [
          "As with many senior executives, the load did not come from one large task. It came from dozens of small open ends - coordination, vendors, administration, follow-up - each too short to justify delegating, and collectively expensive in hours and attention.",
        ],
      },
      {
        kind: "why-alternatives-fell-short",
        body: [
          "A full-time personal assistant was more than the volume required, and splitting the work across several providers handed the management back to him: someone still had to hold the full picture, chase, and close.",
        ],
      },
      {
        kind: "ankora-approach",
        body: [
          "Rather than handing over individual tasks, Gilad handed over responsibility. A dedicated Ankora Operations Manager owns the agreed areas end to end - including the small decisions and the follow-up in between - and comes back to him only when a decision is genuinely his to make.",
        ],
      },
      {
        kind: "how-the-work-is-managed",
        body: [
          "The work runs through one consistent person rather than a rotating desk, supported by technology and AI tools the Operations Manager uses for tracking, prioritisation and coordination. Judgement and accountability stay with a human.",
        ],
      },
      {
        kind: "outcome",
        body: [
          "Day-to-day operational load came down and fewer open loops required his attention, freeing time for the work where he creates the most value.",
        ],
      },
    ],
    areasManaged: ["coordination", "vendors", "administration", "follow-up"],
    outcomes: ["reduced-operational-load", "fewer-open-loops", "end-to-end-ownership", "time-saved"],
    independentEvidence: {
      url: "https://www.linkedin.com/feed/update/urn:li:activity:7507368372758536192/",
      label: "Gilad Komorov's post on LinkedIn",
      type: "LinkedIn",
    },
    image: {
      src: "/customer-stories/gilad-komorov.png",
      alt: "Gilad Komorov",
    },
    relatedSolutions: [
      "/personal-operations-management",
      "/solutions/executives",
      "/ankora-vs-personal-assistant",
      "/ankora-vs-ai-assistants",
    ],
    publishedDate: "2026-09-21",
  },
];

export default stories;
