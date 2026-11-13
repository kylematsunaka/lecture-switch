"""The words on the sample decks' cards (`make_sample_decks.py`).

These are filler for trying the add-on, written to look like what a student
keeps in Anki: a shared boards deck, a few self-made lecture decks, strays.
They are standard textbook facts, but nobody checked them the way a study
deck is checked. Don't study from them.
"""

from __future__ import annotations

from typing import Final, NamedTuple


class Drug(NamedTuple):
    name: str
    system: str
    drug_class: str
    mechanism: str
    use: str
    adverse: str


class Bug(NamedTuple):
    name: str
    category: str
    features: str
    disease: str
    treatment: str


class Disorder(NamedTuple):
    name: str
    group: str
    defect: str
    findings: str
    inheritance: str


class Disease(NamedTuple):
    name: str
    system: str
    hallmark: str


class Lecture(NamedTuple):
    title: str
    # (year, month, day, hour, minute) the cards were typed up.
    made: tuple[int, int, int, int, int]
    # Fill-in-the-blank sentences, blanks marked {{c1::like this}}.
    cards: tuple[str, ...]


class Week(NamedTuple):
    tag: str
    made: tuple[int, int, int, int, int]
    # (question, answer)
    cards: tuple[tuple[str, str], ...]


DRUGS: Final = (
    Drug(
        "Metoprolol",
        "Cardiology",
        "beta-1 selective blocker",
        "Blocks beta-1 receptors, lowering heart rate and contractility",
        "Angina, heart failure, rate control",
        "Bradycardia, fatigue",
    ),
    Drug(
        "Lisinopril",
        "Cardiology",
        "ACE inhibitor",
        "Blocks the conversion of angiotensin I to angiotensin II",
        "Hypertension, heart failure",
        "Dry cough, hyperkalemia, angioedema",
    ),
    Drug(
        "Losartan",
        "Cardiology",
        "angiotensin II receptor blocker",
        "Blocks the AT1 receptor",
        "Hypertension when an ACE inhibitor causes cough",
        "Hyperkalemia",
    ),
    Drug(
        "Amlodipine",
        "Cardiology",
        "dihydropyridine calcium channel blocker",
        "Blocks L-type calcium channels in vascular smooth muscle",
        "Hypertension, angina",
        "Peripheral edema",
    ),
    Drug(
        "Atorvastatin",
        "Cardiology",
        "statin",
        "Inhibits HMG-CoA reductase",
        "High LDL cholesterol",
        "Myopathy, raised liver enzymes",
    ),
    Drug(
        "Digoxin",
        "Cardiology",
        "cardiac glycoside",
        "Inhibits the sodium-potassium ATPase",
        "Heart failure, atrial fibrillation",
        "Yellow-tinted vision, arrhythmias",
    ),
    Drug(
        "Furosemide",
        "Renal",
        "loop diuretic",
        "Blocks the Na-K-2Cl cotransporter in the thick ascending limb",
        "Edema, heart failure",
        "Hypokalemia, ototoxicity",
    ),
    Drug(
        "Hydrochlorothiazide",
        "Renal",
        "thiazide diuretic",
        "Blocks the Na-Cl cotransporter in the distal convoluted tubule",
        "Hypertension",
        "Hypokalemia, hypercalcemia",
    ),
    Drug(
        "Spironolactone",
        "Renal",
        "potassium-sparing diuretic",
        "Blocks the aldosterone receptor",
        "Heart failure, hyperaldosteronism",
        "Hyperkalemia, gynecomastia",
    ),
    Drug(
        "Acetazolamide",
        "Renal",
        "carbonic anhydrase inhibitor",
        "Inhibits carbonic anhydrase in the proximal tubule",
        "Glaucoma, altitude sickness",
        "Metabolic acidosis",
    ),
    Drug(
        "Phenytoin",
        "Neurology",
        "antiepileptic",
        "Blocks voltage-gated sodium channels",
        "Focal and tonic-clonic seizures",
        "Gingival hyperplasia, nystagmus",
    ),
    Drug(
        "Levodopa",
        "Neurology",
        "dopamine precursor",
        "Is converted to dopamine in the brain",
        "Parkinson disease",
        "Dyskinesia",
    ),
    Drug(
        "Sumatriptan",
        "Neurology",
        "triptan",
        "Activates 5-HT1B and 5-HT1D receptors",
        "Acute migraine",
        "Coronary vasospasm",
    ),
    Drug(
        "Sertraline",
        "Neurology",
        "SSRI",
        "Blocks serotonin reuptake",
        "Depression, anxiety",
        "Sexual dysfunction, stomach upset",
    ),
    Drug(
        "Metformin",
        "Endocrine",
        "biguanide",
        "Lowers glucose production by the liver",
        "Type 2 diabetes",
        "Lactic acidosis, stomach upset",
    ),
    Drug(
        "Levothyroxine",
        "Endocrine",
        "thyroid hormone",
        "Replaces T4",
        "Hypothyroidism",
        "Tachycardia, heat intolerance",
    ),
    Drug(
        "Prednisone",
        "Endocrine",
        "glucocorticoid",
        "Binds the glucocorticoid receptor and turns down inflammatory genes",
        "Inflammatory and autoimmune disease",
        "Hyperglycemia, osteoporosis",
    ),
    Drug(
        "Warfarin",
        "Hematology",
        "vitamin K antagonist",
        "Inhibits vitamin K epoxide reductase",
        "Atrial fibrillation, venous thrombosis",
        "Bleeding, birth defects",
    ),
    Drug(
        "Heparin",
        "Hematology",
        "anticoagulant",
        "Activates antithrombin",
        "Acute venous thrombosis, pulmonary embolism",
        "Bleeding, heparin-induced thrombocytopenia",
    ),
    Drug(
        "Aspirin",
        "Hematology",
        "antiplatelet NSAID",
        "Irreversibly inhibits cyclooxygenase",
        "Prevention of heart attack and stroke",
        "Gastric ulcers, tinnitus",
    ),
    Drug(
        "Vancomycin",
        "Microbiology",
        "glycopeptide antibiotic",
        "Binds D-Ala-D-Ala and blocks cell wall synthesis",
        "MRSA; by mouth for C. difficile",
        "Flushing reaction, kidney injury",
    ),
    Drug(
        "Ciprofloxacin",
        "Microbiology",
        "fluoroquinolone",
        "Inhibits DNA gyrase",
        "Gram-negative urinary and gut infections",
        "Tendon rupture",
    ),
    Drug(
        "Azithromycin",
        "Microbiology",
        "macrolide",
        "Binds the 50S ribosomal subunit",
        "Atypical pneumonia, chlamydia",
        "QT prolongation",
    ),
    Drug(
        "Gentamicin",
        "Microbiology",
        "aminoglycoside",
        "Binds the 30S ribosomal subunit",
        "Severe gram-negative infections",
        "Kidney injury, ototoxicity",
    ),
)

BUGS: Final = (
    Bug(
        "Staphylococcus aureus",
        "Gram-positive cocci",
        "Catalase and coagulase positive, in clusters",
        "Skin abscesses, endocarditis, toxic shock syndrome",
        "Nafcillin; vancomycin for MRSA",
    ),
    Bug(
        "Streptococcus pyogenes",
        "Gram-positive cocci",
        "Beta-hemolytic, bacitracin sensitive",
        "Pharyngitis, impetigo, rheumatic fever",
        "Penicillin",
    ),
    Bug(
        "Streptococcus pneumoniae",
        "Gram-positive cocci",
        "Lancet-shaped diplococci, optochin sensitive",
        "Lobar pneumonia, meningitis, otitis media",
        "Ceftriaxone",
    ),
    Bug(
        "Enterococcus faecalis",
        "Gram-positive cocci",
        "Grows in bile and 6.5% salt",
        "Urinary tract infection, endocarditis",
        "Ampicillin",
    ),
    Bug(
        "Clostridioides difficile",
        "Gram-positive rods",
        "Spore-forming anaerobe making toxins A and B",
        "Pseudomembranous colitis after antibiotics",
        "Vancomycin by mouth",
    ),
    Bug(
        "Clostridium tetani",
        "Gram-positive rods",
        "Its toxin blocks GABA and glycine release",
        "Spastic paralysis and lockjaw",
        "Antitoxin and wound care; prevented by the toxoid vaccine",
    ),
    Bug(
        "Listeria monocytogenes",
        "Gram-positive rods",
        "Tumbling motility; grows in the cold",
        "Meningitis in newborns and the elderly",
        "Ampicillin",
    ),
    Bug(
        "Bacillus anthracis",
        "Gram-positive rods",
        "Spore-forming, with a protein capsule",
        "Black skin eschar; inhalational anthrax",
        "Ciprofloxacin",
    ),
    Bug(
        "Escherichia coli",
        "Gram-negative rods",
        "Ferments lactose",
        "Urinary tract infection, traveler's diarrhea",
        "Nitrofurantoin for a simple bladder infection",
    ),
    Bug(
        "Pseudomonas aeruginosa",
        "Gram-negative rods",
        "Oxidase positive, with blue-green pigment",
        "Burn wound infection; pneumonia in cystic fibrosis",
        "Piperacillin-tazobactam",
    ),
    Bug(
        "Klebsiella pneumoniae",
        "Gram-negative rods",
        "Mucoid capsule; ferments lactose",
        "Aspiration pneumonia with currant jelly sputum",
        "A third-generation cephalosporin",
    ),
    Bug(
        "Helicobacter pylori",
        "Gram-negative rods",
        "Curved and urease positive",
        "Duodenal ulcers; raises the risk of gastric cancer",
        "A proton pump inhibitor, clarithromycin and amoxicillin",
    ),
    Bug(
        "Neisseria meningitidis",
        "Gram-negative cocci",
        "Ferments maltose and glucose; has a capsule",
        "Meningitis with a petechial rash",
        "Ceftriaxone",
    ),
    Bug(
        "Neisseria gonorrhoeae",
        "Gram-negative cocci",
        "Ferments glucose only; no capsule",
        "Urethritis, septic arthritis",
        "Ceftriaxone",
    ),
    Bug(
        "Moraxella catarrhalis",
        "Gram-negative cocci",
        "Oxidase positive diplococci",
        "Otitis media, COPD flares",
        "Amoxicillin-clavulanate",
    ),
    Bug(
        "Epstein-Barr virus",
        "Viruses",
        "Infects B cells; atypical lymphocytes on the smear",
        "Infectious mononucleosis",
        "Supportive care",
    ),
    Bug(
        "Influenza virus",
        "Viruses",
        "Segmented RNA genome; antigenic shift",
        "Seasonal flu, pneumonia",
        "Oseltamivir",
    ),
    Bug(
        "Hepatitis B virus",
        "Viruses",
        "DNA virus that carries a reverse transcriptase",
        "Acute and chronic hepatitis, liver cancer",
        "Tenofovir or entecavir",
    ),
    Bug(
        "Varicella-zoster virus",
        "Viruses",
        "Stays latent in dorsal root ganglia",
        "Chickenpox, then shingles",
        "Acyclovir",
    ),
    Bug(
        "Candida albicans",
        "Fungi",
        "Budding yeast with pseudohyphae",
        "Thrush, vaginitis",
        "Fluconazole",
    ),
    Bug(
        "Cryptococcus neoformans",
        "Fungi",
        "Thick capsule seen with India ink",
        "Meningitis in AIDS",
        "Amphotericin B with flucytosine",
    ),
    Bug(
        "Aspergillus fumigatus",
        "Fungi",
        "Septate hyphae branching at acute angles",
        "A fungus ball in a lung cavity; invasive disease in neutropenia",
        "Voriconazole",
    ),
)

DISORDERS: Final = (
    Disorder(
        "Phenylketonuria",
        "Amino_acids",
        "phenylalanine hydroxylase deficiency",
        "Intellectual disability and a musty odor",
        "Autosomal recessive",
    ),
    Disorder(
        "Tay-Sachs disease",
        "Lysosomal_storage",
        "hexosaminidase A deficiency",
        "Cherry-red macula with no enlarged liver or spleen",
        "Autosomal recessive",
    ),
    Disorder(
        "Gaucher disease",
        "Lysosomal_storage",
        "glucocerebrosidase deficiency",
        "Enlarged liver and spleen, bone crises",
        "Autosomal recessive",
    ),
    Disorder(
        "McArdle disease",
        "Glycogen_storage",
        "muscle glycogen phosphorylase deficiency",
        "Cramps with exercise, myoglobin in the urine",
        "Autosomal recessive",
    ),
    Disorder(
        "Von Gierke disease",
        "Glycogen_storage",
        "glucose-6-phosphatase deficiency",
        "Severe fasting hypoglycemia and lactic acidosis",
        "Autosomal recessive",
    ),
    Disorder(
        "Lesch-Nyhan syndrome",
        "Purines",
        "HGPRT deficiency",
        "Self-injury and gout",
        "X-linked recessive",
    ),
    Disorder(
        "G6PD deficiency",
        "Red_cells",
        "glucose-6-phosphate dehydrogenase deficiency",
        "Hemolysis after oxidant stress, Heinz bodies",
        "X-linked recessive",
    ),
    Disorder(
        "Cystic fibrosis",
        "Genetics",
        "a defect in the CFTR chloride channel",
        "Thick mucus and repeated lung infections",
        "Autosomal recessive",
    ),
    Disorder(
        "Marfan syndrome",
        "Genetics",
        "a defect in fibrillin-1",
        "Tall stature, lens dislocation, a widened aortic root",
        "Autosomal dominant",
    ),
    Disorder(
        "Huntington disease",
        "Genetics",
        "a CAG repeat expansion",
        "Chorea and atrophy of the caudate",
        "Autosomal dominant",
    ),
    Disorder(
        "Duchenne muscular dystrophy",
        "Genetics",
        "frameshift deletions in dystrophin",
        "Enlarged calves and the Gowers sign",
        "X-linked recessive",
    ),
    Disorder(
        "Familial hypercholesterolemia",
        "Genetics",
        "a defect in the LDL receptor",
        "Tendon xanthomas and early heart attacks",
        "Autosomal dominant",
    ),
)

DISEASES: Final = (
    Disease("Myocardial infarction", "Cardiology", "coagulative necrosis of heart muscle"),
    Disease(
        "Aortic stenosis",
        "Cardiology",
        "a crescendo-decrescendo systolic murmur that radiates to the carotids",
    ),
    Disease("Infective endocarditis", "Cardiology", "vegetations on the heart valves"),
    Disease("Minimal change disease", "Renal", "effacement of podocyte foot processes"),
    Disease(
        "Poststreptococcal glomerulonephritis",
        "Renal",
        "subepithelial humps weeks after a strep infection",
    ),
    Disease("Renal cell carcinoma", "Renal", "clear cells, with blood in the urine"),
    Disease("Alzheimer disease", "Neurology", "amyloid plaques and neurofibrillary tangles"),
    Disease(
        "Parkinson disease",
        "Neurology",
        "loss of dopamine neurons in the substantia nigra, with Lewy bodies",
    ),
    Disease(
        "Multiple sclerosis",
        "Neurology",
        "demyelinating plaques separated in time and space",
    ),
    Disease("Graves disease", "Endocrine", "antibodies that stimulate the TSH receptor"),
    Disease("Type 1 diabetes", "Endocrine", "autoimmune destruction of pancreatic beta cells"),
    Disease("Cushing syndrome", "Endocrine", "excess cortisol, with central obesity and striae"),
)

LECTURES: Final = (
    Lecture(
        "Skin",
        (2026, 10, 26, 13, 10),
        (
            "The deepest layer of the epidermis is the {{c1::stratum basale}}.",
            "{{c1::Keratinocytes}} make up most of the cells of the epidermis.",
            "{{c1::Melanocytes}} sit in the stratum basale and pass melanin to keratinocytes.",
            "{{c1::Langerhans cells}} are the antigen-presenting cells of the epidermis.",
            "The dermis has a papillary layer and a deeper {{c1::reticular}} layer.",
            "{{c1::Merkel cells}} in the epidermis sense light touch.",
            "Thick skin has a {{c1::stratum lucidum}}; thin skin does not.",
        ),
    ),
    Lecture(
        "Bone",
        (2026, 10, 28, 14, 5),
        (
            "{{c1::Osteoblasts}} build bone by laying down osteoid.",
            "{{c1::Osteoclasts}} resorb bone and come from the monocyte line.",
            "{{c1::Osteocytes}} sit in lacunae and sense the load on a bone.",
            "Long bones grow in length at the {{c1::epiphyseal plate}}.",
            "{{c1::Endochondral ossification}} replaces a cartilage model with bone.",
            "The flat bones of the skull form by {{c1::intramembranous ossification}}.",
            "Parathyroid hormone raises blood calcium by increasing bone {{c1::resorption}}.",
        ),
    ),
    Lecture(
        "Muscle contraction",
        (2026, 10, 30, 13, 40),
        (
            "Calcium binds {{c1::troponin C}}, which moves tropomyosin off actin.",
            "The {{c1::sarcoplasmic reticulum}} stores calcium in skeletal muscle.",
            "ATP binding releases the {{c1::myosin head}} from actin.",
            "During contraction the {{c1::I band}} shortens and the A band does not.",
            "{{c1::T tubules}} carry the action potential deep into the muscle fiber.",
            "The dihydropyridine receptor is coupled to the {{c1::ryanodine receptor}}.",
            "Rigor mortis happens because no {{c1::ATP}} is left to release the myosin head.",
        ),
    ),
    Lecture(
        "Neuromuscular junction",
        (2026, 11, 2, 15, 20),
        (
            "The neuromuscular junction uses {{c1::acetylcholine}} as its transmitter.",
            "{{c1::Acetylcholinesterase}} breaks down acetylcholine in the synaptic cleft.",
            "Myasthenia gravis: antibodies against the {{c1::nicotinic acetylcholine receptor}}.",
            "Lambert-Eaton syndrome: antibodies against {{c1::calcium channels}} at the "
            "neuromuscular junction.",
            "Botulinum toxin blocks {{c1::acetylcholine release}} at the neuromuscular junction.",
            "Weakness in myasthenia gravis gets {{c1::worse}} with use.",
            "{{c1::Succinylcholine}} is a depolarizing blocker at the neuromuscular junction.",
        ),
    ),
    Lecture(
        "Brachial plexus",
        (2026, 11, 4, 13, 15),
        (
            "The brachial plexus comes from roots {{c1::C5 to T1}}.",
            "Erb palsy injures the {{c1::upper trunk}} of the brachial plexus.",
            "Klumpke palsy injures the {{c1::lower trunk}} of the brachial plexus.",
            "The {{c1::long thoracic nerve}} leaves the brachial plexus roots to supply "
            "serratus anterior.",
            "The {{c1::axillary nerve}} is at risk in a surgical neck fracture of the humerus.",
            "The {{c1::radial nerve}} is at risk in a midshaft fracture of the humerus.",
            "The {{c1::musculocutaneous nerve}} supplies the biceps and brachialis.",
        ),
    ),
    Lecture(
        "Shoulder",
        (2026, 11, 6, 14, 30),
        (
            "The rotator cuff is supraspinatus, infraspinatus, teres minor and "
            "{{c1::subscapularis}}.",
            "{{c1::Supraspinatus}} is the rotator cuff muscle torn most often.",
            "{{c1::Infraspinatus}} and teres minor turn the arm outward.",
            "{{c1::Subscapularis}} is the only rotator cuff muscle that turns the arm inward.",
            "The {{c1::suprascapular nerve}} supplies two rotator cuff muscles.",
            "The shoulder dislocates {{c1::anteriorly}} most often.",
            "The deltoid abducts the arm from 15 to {{c1::90}} degrees.",
        ),
    ),
    Lecture(
        "Wrist and hand",
        (2026, 11, 9, 13, 5),
        (
            "The {{c1::median nerve}} runs through the carpal tunnel.",
            "Carpal tunnel syndrome wastes the {{c1::thenar}} muscles.",
            "The carpal tunnel holds the median nerve and {{c1::nine}} flexor tendons.",
            "The {{c1::ulnar nerve}} passes through Guyon canal, outside the carpal tunnel.",
            "A fall on an outstretched hand most often breaks the {{c1::scaphoid}}.",
            "The scaphoid is at risk of {{c1::avascular necrosis}} after a fracture.",
            "The {{c1::recurrent branch}} of the median nerve supplies the thenar muscles.",
        ),
    ),
    Lecture(
        "Collagen",
        (2026, 11, 11, 15, 45),
        (
            "{{c1::Type I}} collagen is found in bone, skin and tendon.",
            "{{c1::Type II}} collagen is found in cartilage.",
            "{{c1::Type III}} collagen is found in blood vessels and granulation tissue.",
            "{{c1::Type IV}} collagen is found in basement membranes.",
            "Vitamin C is needed to {{c1::hydroxylate}} proline and lysine in collagen.",
            "Osteogenesis imperfecta is a defect in {{c1::type I}} collagen.",
            "Ehlers-Danlos syndrome gives stretchy skin and {{c1::hypermobile}} joints.",
        ),
    ),
)

WEEKS: Final = (
    Week(
        "FIM::Week_1::Enzymes",
        (2026, 8, 17, 16, 0),
        (
            (
                "What does a competitive inhibitor do to Km and Vmax?",
                "Km rises; Vmax stays the same.",
            ),
            (
                "What does a noncompetitive inhibitor do to Km and Vmax?",
                "Km stays the same; Vmax falls.",
            ),
            ("What is Km?", "The substrate concentration at half of Vmax."),
            ("On a Lineweaver-Burk plot, what is the y-intercept?", "1/Vmax."),
            ("What shape is an allosteric enzyme's curve?", "Sigmoidal, from cooperative binding."),
            ("What does a low Km mean?", "High affinity for the substrate."),
        ),
    ),
    Week(
        "FIM::Week_2::Glycolysis",
        (2026, 8, 24, 16, 30),
        (
            ("Rate-limiting enzyme of glycolysis?", "Phosphofructokinase-1."),
            ("Net ATP from glycolysis for each glucose?", "2 ATP."),
            ("Which enzyme traps glucose in the cell?", "Hexokinase; glucokinase in the liver."),
            ("What activates phosphofructokinase-1?", "Fructose 2,6-bisphosphate."),
            ("What does pyruvate kinase deficiency cause?", "Hemolytic anemia."),
            ("Where in the cell does glycolysis happen?", "The cytosol."),
        ),
    ),
    Week(
        "FIM::Week_3::TCA_and_ETC",
        (2026, 8, 31, 15, 45),
        (
            ("Rate-limiting enzyme of the TCA cycle?", "Isocitrate dehydrogenase."),
            (
                "Cofactors of pyruvate dehydrogenase?",
                "Thiamine, lipoic acid, CoA, FAD and NAD.",
            ),
            ("What does cyanide inhibit?", "Complex IV, cytochrome c oxidase."),
            ("What does oligomycin inhibit?", "ATP synthase."),
            (
                "What do uncouplers such as dinitrophenol do?",
                "Let protons leak across the membrane, making heat instead of ATP.",
            ),
            ("Where does the TCA cycle run?", "The mitochondrial matrix."),
        ),
    ),
    Week(
        "FIM::Week_4::DNA_replication",
        (2026, 9, 8, 16, 10),
        (
            ("Which enzyme unwinds DNA at the fork?", "Helicase."),
            ("Which enzyme makes the RNA primer?", "Primase."),
            ("In which direction is DNA made?", "5' to 3'."),
            ("What joins Okazaki fragments?", "DNA ligase."),
            ("What relieves supercoiling ahead of the fork?", "Topoisomerase."),
            ("Which activity proofreads new DNA?", "The 3' to 5' exonuclease."),
        ),
    ),
    Week(
        "FIM::Week_5::Transcription_and_translation",
        (2026, 9, 14, 16, 20),
        (
            ("Which RNA polymerase makes mRNA?", "RNA polymerase II."),
            ("What is the start codon?", "AUG, for methionine."),
            ("What does the 5' cap do?", "Protects mRNA and helps the ribosome bind."),
            ("What removes introns?", "The spliceosome."),
            ("What are the stop codons?", "UAA, UAG and UGA."),
            ("Which enzyme loads an amino acid onto tRNA?", "Aminoacyl-tRNA synthetase."),
        ),
    ),
    Week(
        "FIM::Week_6::Cell_cycle",
        (2026, 9, 21, 15, 50),
        (
            ("Which checkpoint does p53 guard?", "G1 to S."),
            (
                "What does Rb do while it is not phosphorylated?",
                "Binds E2F and holds the cell in G1.",
            ),
            ("What drives the cell cycle forward?", "Cyclins bound to cyclin-dependent kinases."),
            ("In which phase is DNA copied?", "S phase."),
            ("Which cells stay in G0 for good?", "Neurons and heart muscle."),
            ("Where does vincristine stop the cell cycle?", "In mitosis."),
        ),
    ),
)

MISSED: Final = (
    ("Most common cause of community-acquired pneumonia?", "Streptococcus pneumoniae."),
    ("Nerve injured in a fibular neck fracture?", "Common fibular nerve, causing foot drop."),
    ("Antidote for an acetaminophen overdose?", "N-acetylcysteine."),
    ("Vitamin that is low in pernicious anemia?", "B12."),
    ("Murmur of mitral regurgitation?", "Holosystolic, radiating to the axilla."),
    ("Electrolyte problem behind peaked T waves?", "Hyperkalemia."),
    ("Antibody specific for rheumatoid arthritis?", "Anti-CCP."),
    ("Nerve behind a positive Trendelenburg sign?", "Superior gluteal nerve."),
    ("Three signs of Horner syndrome?", "Ptosis, miosis and anhidrosis."),
    ("Bone tumor that shows a Codman triangle?", "Osteosarcoma."),
)

# What ends up in Default: cards typed in a hurry and never filed.
STRAYS: Final = (
    ("Capital of Australia", "Canberra"),
    ("Normal resting heart rate for an adult", "60 to 100 beats a minute"),
    ("test", "test"),
)
