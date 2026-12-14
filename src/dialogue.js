// Ryan's Legacy — Chapter 1 dialogue data.
// Founder plot 2026-12-12 (CHAPTER1_STORY.md), lines trimmed for play from
// CHAPTER1_SCRIPT.md. Plot, order and ending unchanged; the building owner
// is never seen or named. Stable line ids: audio/voice wires by `id`, so do
// not renumber existing lines — add new ids instead.
// Shape: SCENES[sceneId] = { phone?:bool, mood, lines:[{id,speaker,text,pose?}] }
// speaker ids: ryan | mira | man1 | man2 | officer | narration
const L = (id, speaker, text, pose) => (pose ? { id, speaker, text, pose } : { id, speaker, text });

export const SPEAKERS = {
  ryan: 'RYAN', mira: 'MIRA', man1: 'MAN', man2: 'MAN',
  officer: 'OFFICER', narration: '',
};

export const SCENES = {
  wake_call: { phone: true, mood: 'sad', lines: [
    L('ch1_wake_01', 'narration', 'Morning. Waves, far below the jungle. A phone buzzes on wood.', 'sleep'),
    L('ch1_wake_02', 'mira', 'Ryan? Are you awake?', 'phone'),
    L('ch1_wake_03', 'ryan', 'I am now.', 'phone'),
    L('ch1_wake_04', 'mira', "Sorry. I wouldn't call this early if it wasn't important.", 'phone'),
    L('ch1_wake_05', 'ryan', 'What happened?', 'phone'),
    L('ch1_wake_06', 'mira', 'Not on the phone. Come to the cafe. Please.', 'phone'),
    L('ch1_wake_07', 'ryan', 'Give me ten minutes.', 'phone'),
    L('ch1_wake_08', 'mira', 'The road from your place takes longer than ten minutes.', 'phone'),
    L('ch1_wake_09', 'ryan', "Then don't start worrying until I get there.", 'phone'),
    L('ch1_wake_10', 'narration', 'Mira sounded afraid. Mira never sounds afraid.'),
  ] },
  drive_thought: { mood: 'roam', lines: [
    L('ch1_drive_01', 'ryan', '"Not on the phone." ...That\'s never good.'),
  ] },
  cafe_coffee: { mood: 'sad', lines: [
    L('ch1_coffee_01', 'mira', 'You came.', 'talk'),
    L('ch1_coffee_02', 'ryan', 'You called.'),
    L('ch1_coffee_03', 'mira', 'Drink first. You look like you slept in that shirt.', 'talk'),
    L('ch1_coffee_04', 'ryan', 'Mira.'),
    L('ch1_coffee_05', 'mira', "...Okay. The owner of that building — he wants this cafe gone. He says it's in the way of his work. His building, his plans.", 'talk'),
    L('ch1_coffee_06', 'ryan', 'Did he threaten you?'),
    L('ch1_coffee_07', 'mira', 'Men like him don\'t threaten. They "inform." They smile and tell you what is going to happen.', 'talk'),
    L('ch1_coffee_08', 'ryan', 'And what did you tell them?'),
    L('ch1_coffee_09', 'mira', 'That this cafe is mine. Every chair. Every cup. I built this from nothing, Ryan. I am not walking away because a rich man drew a line on a map.', 'talk'),
    L('ch1_coffee_10', 'ryan', 'I know.'),
    L('ch1_coffee_11', 'mira', 'Then why do you look worried?', 'talk'),
    L('ch1_coffee_12', 'ryan', 'Because I know you.'),
    L('ch1_coffee_13', 'ryan', 'Listen to me. If anything happens — anything — you call me first. Not after. First. I will look into it.'),
    L('ch1_coffee_14', 'mira', 'And do what?', 'talk'),
    L('ch1_coffee_15', 'ryan', 'Whatever needs doing.'),
    L('ch1_coffee_16', 'mira', 'Ryan. Thank you.', 'talk'),
    L('ch1_coffee_17', 'ryan', 'Coffee was good.'),
  ] },
  roam_thought: { mood: 'roam', lines: [
    L('ch1_roam_01', 'ryan', 'She built that cafe from nothing. ...And he thinks he can just take it.'),
  ] },
  second_call: { phone: true, mood: 'tension', lines: [
    L('ch1_call2_01', 'mira', "Ryan. Ryan, they're here.", 'phone'),
    L('ch1_call2_02', 'ryan', 'Who?', 'phone'),
    L('ch1_call2_03', 'mira', "His men. Four of them. They're telling everyone to get out — they say the cafe closes today —", 'phone'),
    L('ch1_call2_04', 'man1', 'Put the phone down.', 'phone'),
    L('ch1_call2_05', 'mira', "Don't touch me!", 'phone'),
    L('ch1_call2_06', 'ryan', "Mira. Listen. Go behind the counter. I'm coming.", 'phone'),
    L('ch1_call2_07', 'mira', 'Hurry.', 'phone'),
    L('ch1_call2_08', 'ryan', 'Hold on. Just hold on.'),
  ] },
  cafe_confrontation: { mood: 'tension', lines: [
    L('ch1_conf_01', 'man1', 'Nothing to see here! This place is finished. Find another cafe.', 'talk'),
    L('ch1_conf_02', 'mira', 'This is my cafe. Get away from my door.', 'talk'),
    L('ch1_conf_03', 'man1', "Your door? Lady, you don't own the ground you're standing on. You just don't know it yet.", 'talk'),
    L('ch1_conf_04', 'ryan', 'She asked you to leave.'),
    L('ch1_conf_05', 'man1', 'And who are you?', 'talk'),
    L('ch1_conf_06', 'ryan', 'The one she called.'),
    L('ch1_conf_07', 'man2', 'Go home, hero. This is business.', 'talk'),
    L('ch1_conf_08', 'ryan', 'Then do your business somewhere else.'),
    L('ch1_conf_09', 'narration', 'The man shoves Ryan. Ryan looks at the hand on his chest. Then at Mira.'),
  ] },
  cafe_after_fight: { mood: 'tension', lines: [
    L('ch1_after_01', 'ryan', 'Tell your boss the cafe stays.', 'hurt'),
    L('ch1_after_02', 'mira', 'Ryan, your hand —', 'talk'),
    L('ch1_after_03', 'ryan', "I'm fine. Are you?"),
    L('ch1_after_04', 'mira', 'I... yes. Yes.', 'talk'),
    L('ch1_after_05', 'narration', 'Sirens. The crowd suddenly finds somewhere else to look.'),
  ] },
  police: { mood: 'tension', lines: [
    L('ch1_police_01', 'narration', 'The men are put in the car. Nobody writes anything down. Nobody asks Mira what happened.'),
    L('ch1_police_02', 'officer', 'You too. In the car.', 'talk'),
    L('ch1_police_03', 'mira', 'No! Officer, please — he was helping me. Those men came to shut my cafe. He stopped them. Ask anyone here!', 'talk'),
    L('ch1_police_04', 'officer', '...Anyone?', 'talk'),
    L('ch1_police_05', 'narration', 'Silence. People look at the ground.'),
    L('ch1_police_06', 'mira', 'I am telling you the truth.', 'talk'),
    L('ch1_police_07', 'officer', "You're lucky she talks fast.", 'talk'),
    L('ch1_police_08', 'ryan', 'Where are you taking them?'),
    L('ch1_police_09', 'officer', 'Station. Where else?', 'talk'),
    L('ch1_police_10', 'ryan', 'Good.'),
    L('ch1_police_11', 'mira', "It's over. Tell me it's over.", 'talk'),
    L('ch1_police_12', 'ryan', "Go inside. Make coffee. I'll call you later."),
    L('ch1_police_13', 'narration', 'He does not say it is over.'),
  ] },
  mira_call3: { phone: true, mood: 'sad', lines: [
    L('ch1_call3_01', 'mira', 'I keep thinking... if you got arrested because of me —', 'phone'),
    L('ch1_call3_02', 'ryan', "I didn't.", 'phone'),
    L('ch1_call3_03', 'mira', 'Ryan —', 'phone'),
    L('ch1_call3_04', 'ryan', 'Mira. Eat something. Lock up early today.', 'phone'),
  ] },
  cigarette: { mood: 'tension', lines: [
    L('ch1_cig_01', 'narration', 'For the first time all day, nothing is happening. City sounds. Smoke.', 'smoke'),
    L('ch1_cig_02', 'narration', 'A police car stops. The same men get out. No handcuffs. One stretches like a man leaving a taxi.', 'smoke'),
    L('ch1_cig_03', 'narration', 'One of them says something to the officer. The officer laughs. The car drives away.', 'smoke'),
    L('ch1_cig_04', 'ryan', 'Station. Where else.'),
    L('ch1_cig_05', 'narration', 'He drops the cigarette and crushes it under his shoe.'),
    L('ch1_cig_06', 'man2', "It's him! Go, go, go!", 'talk'),
    L('ch1_cig_07', 'ryan', 'Hey! STOP!'),
  ] },
  chase_escape: { mood: 'sad', lines: [
    L('ch1_chase_01', 'narration', 'Brake lights. Horns. Then just traffic, moving like nothing happened.'),
    L('ch1_chase_02', 'ryan', '...Who are you people?', 'hurt'),
  ] },
  sleep: { mood: 'sad', lines: [
    L('ch1_sleep_01', 'narration', 'No call from Mira. He almost calls her. He doesn\'t.'),
    L('ch1_sleep_02', 'ryan', "She'll be fine."),
    L('ch1_sleep_03', 'narration', 'Black. Waves. Morning light — the same house, but today there is no phone call.', 'sleep'),
  ] },
  ambush: { mood: 'tension', lines: [
    L('ch1_amb_01', 'man1', 'Morning, hero.', 'talk'),
    L('ch1_amb_02', 'ryan', 'You should be in a cell.'),
    L('ch1_amb_03', 'man1', 'We were. For about ten minutes. Nice people, your police.', 'talk'),
    L('ch1_amb_04', 'man2', 'You embarrassed us yesterday. In front of everyone.', 'talk'),
    L('ch1_amb_05', 'ryan', "You came for a woman's cafe. You embarrassed yourselves."),
    L('ch1_amb_06', 'narration', 'That is when they hit him.', 'hurt'),
  ] },
  reveal: { mood: 'tension', lines: [
    L('ch1_reveal_01', 'ryan', 'Who is he? The building owner. Talk.', 'hurt'),
    L('ch1_reveal_02', 'man1', "You really don't know. God. You really don't know who you touched.", 'hurt'),
    L('ch1_reveal_03', 'ryan', 'Then tell me.'),
    L('ch1_reveal_04', 'man1', "He owns buildings the way you own shirts. That's just what people see. Underneath... he's the man. The big one. Police, land, ports — everything in this city asks him first.", 'hurt'),
    L('ch1_reveal_05', 'ryan', 'A mafia.'),
    L('ch1_reveal_06', 'man1', "Don't say it like it's a movie. Men disappear for less than what you did yesterday. Killing is nothing to him. Nothing. You understand?", 'hurt'),
    L('ch1_reveal_07', 'man1', 'Your Mira? He could have ended that in one night. He didn\'t. Small matter, he said. Settle it quietly. He was being kind.', 'hurt'),
    L('ch1_reveal_08', 'ryan', 'Kind.'),
    L('ch1_reveal_09', 'man1', 'Yesterday you made it loud.', 'hurt'),
    L('ch1_reveal_10', 'ryan', "Mira won't leave that cafe. Not for money. Not for fear. ...So he is the one who has to understand."),
  ] },
  final: { mood: 'sad', lines: [
    L('ch1_final_01', 'man1', 'Hey! Hero!', 'hurt'),
    L('ch1_final_02', 'man1', 'Whatever you do... however strong you think you are... that man can kill her. One phone call. That\'s all Mira is to him. One phone call.', 'hurt'),
    L('ch1_final_03', 'ryan', 'Then tell him something for me.'),
    L('ch1_final_04', 'man1', 'What?', 'hurt'),
    L('ch1_final_05', 'ryan', 'Before her... he will have to kill me.'),
  ] },
};

export const ALL_LINES = Object.values(SCENES).flatMap((s) => s.lines);
