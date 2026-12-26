/** Teams and players are invented, so simulated figures are never pinned on a real cricketer. */
export type Style = 'pace' | 'spin';
export interface Player { name: string; bat: number; bowls?: Style }
export interface Team { name: string; short: string; players: Player[] }

const team = (name: string, short: string, rows: [string, number, Style?][]): Team => ({
  name, short, players: rows.map(([n, bat, bowls]) => ({ name: n, bat, bowls })),
});

export const TEAMS: Record<string, Team> = {
  MUM: team('Mumbai Meteors', 'MUM', [
    ['Arjun Deshmukh', 0.9], ['Kabir Sethna', 0.85], ['Rohan Naik', 0.95], ['Veer Malhotra', 0.85],
    ['Imran Qazi', 0.8, 'spin'], ['Dev Pradhan', 0.75, 'pace'], ['Neel Kamat', 0.55, 'spin'],
    ['Farhan Lokhande', 0.35, 'pace'], ['Yash Bhosale', 0.25, 'pace'], ['Tejas Gawde', 0.15, 'spin'],
    ['Omkar Shirke', 0.1, 'pace'],
  ]),
  CHN: team('Chennai Chargers', 'CHN', [
    ['Karthik Sundaram', 0.9], ['Aditya Venkat', 0.9], ['Surya Raghavan', 0.95], ['Manoj Pillai', 0.8],
    ['Vikram Iyengar', 0.8, 'pace'], ['Ashwath Mohan', 0.7, 'spin'], ['Dinesh Kumaran', 0.55, 'pace'],
    ['Praveen Selvam', 0.35, 'spin'], ['Hari Balan', 0.25, 'pace'], ['Gokul Nathan', 0.15, 'spin'],
    ['Bala Murugan', 0.1, 'pace'],
  ]),
  DEL: team('Delhi Dynamos', 'DEL', [
    ['Ishaan Khurana', 0.9], ['Rishabh Ahuja', 0.85], ['Samar Bedi', 0.95], ['Kunal Dagar', 0.85],
    ['Zaid Ansari', 0.8, 'spin'], ['Mohit Tanwar', 0.7, 'pace'], ['Lakshay Sood', 0.55, 'spin'],
    ['Gurpreet Mann', 0.35, 'pace'], ['Nikhil Rawat', 0.25, 'pace'], ['Ankit Solanki', 0.15, 'spin'],
    ['Harsh Vohra', 0.1, 'pace'],
  ]),
  KOL: team('Kolkata Kings', 'KOL', [
    ['Sourish Banerjee', 0.9], ['Ayan Mitra', 0.85], ['Debjit Ghosh', 0.95], ['Rahul Chatterjee', 0.8],
    ['Wasim Sheikh', 0.8, 'pace'], ['Pritam Dutta', 0.7, 'spin'], ['Anik Bose', 0.55, 'pace'],
    ['Subho Lahiri', 0.35, 'spin'], ['Rajat Mondal', 0.25, 'pace'], ['Tanmoy Kundu', 0.15, 'spin'],
    ['Bishal Roy', 0.1, 'pace'],
  ]),
};
