# Personal Data Identification Specification (UK GDPR / DPA 2018)

> **Authoritative Reference:** This document is the canonical specification for personal data detection, classification, exclusion, and verification in Project Legal. All detector rules, guard checks, and test cases must adhere to this specification strictly, while remaining algorithmic and free of hardcoded name/term lists (see [PROJECT_CONTEXT_AND_RULES.md](PROJECT_CONTEXT_AND_RULES.md)).

---

## 1. Understanding Personal Data

Under **Article 4(1) of the UK GDPR**, *personal data* means any information relating to an **identified or identifiable living individual**. The individual does not necessarily have to be identified by their name; they may also be identifiable through a combination of information, details, or characteristics.

For this tool, personal data must be understood broadly—not limited to obvious identifiers such as names, addresses, or telephone numbers. It includes information about someone's employment, financial circumstances, physical characteristics, opinions, personal relationships, and professional activities.

The tool must recognise both:
- **Direct identification:** Information that identifies an individual on its own or with very little additional information.
- **Indirect identification:** Information that may not identify someone independently but could identify them when combined with other available information.

Information must also **relate to** the individual: it may be about them, reveal something about them, or be used to make decisions affecting them.

---

## 2. Categories of Personal Data the Tool Should Identify

### A. Direct Identifiers
Details that can directly identify an individual (first categories recognised by the tool):
- **Full names:** First names, surnames, maiden names, aliases, former names, and preferred names.
- **Contact details:** Personal telephone numbers, mobile numbers, email addresses, and postal addresses.
- **Identification numbers:** Passport numbers, National Insurance numbers, driving licence numbers, NHS numbers, tax identification numbers, and other government-issued identifiers.
- **Date of birth:** Full dates of birth and other identifying combinations of birth details.
- **Location information:** Home addresses, residential postcodes, GPS coordinates, and precise location records.
- **Online identifiers:** IP addresses, cookie identifiers, account usernames, online handles, device IDs, and other digital identifiers.
- **Vehicle identifiers:** Vehicle registration numbers where they can be linked to an individual.

*Legal document examples:* A client's name and address in a witness statement; an NI number in an employment tribunal bundle; a passport number in an immigration document; a personal email address in correspondence; a vehicle registration number in an accident report.

### B. Indirect Identifiers
Information that may not identify someone independently but can distinguish or identify them when combined with other information:
- Job titles, particularly where the position is held by only one person.
- Workplace, department, or organisational details.
- Specific dates of employment, appointments, or incidents.
- Educational institutions, qualifications, and graduation dates.
- Family relationships (e.g. references to someone's spouse, child, or parent).
- Unusual physical descriptions or distinguishing characteristics.
- A combination of age, gender, location, and occupation.
- Details of a particular incident that make the individual recognisable.
- A person's role in a small organisation or a particular legal proceeding.

*Examples:* `"the only female regional manager at the Manchester office who joined in March 2022"`; `"the neighbour living in flat 12 who reported the incident on 14 October"`.

### C. Physical and Physiological Information
- Photographs and identifiable images of individuals.
- Height, weight, and physical descriptions.
- Fingerprints and other physical characteristics.
- Medical examination records.
- Heart rate, blood pressure, and other physiological measurements.
- Information about disabilities or physical limitations.
- Records relating to injuries or physical conditions.

### D. Mental and Psychological Information
- Mental health assessments and psychological reports.
- Personal opinions and statements.
- Records of emotional distress.
- Workplace performance assessments and personality assessments.
- Comments or observations about an individual's behaviour.
- Inferences about someone's intentions, capabilities, or state of mind.

### E. Economic and Financial Information
- Salary and remuneration details.
- Bank account numbers and sort codes.
- Tax records and tax identification details.
- Pension information.
- Credit history and financial statements.
- Details of debts, loans, and outstanding payments.
- Benefits and welfare information.
- Property ownership and financial interests.
- Information about an individual's income or financial circumstances.

### F. Cultural and Social Information
- Family relationships and marital status.
- Information about children and dependants.
- Social relationships and personal associations.
- Cultural background and traditions.
- Membership of particular social groups.
- Personal circumstances and lifestyle information.

### G. Professional and Employment Information
- Employee names and job titles.
- Corporate email addresses identifying individual employees (e.g. `j.smith@company.com`).
- Work telephone numbers and direct extensions.
- Employment contracts and personnel records.
- Performance reviews and disciplinary records.
- Details of promotions, dismissals, and grievances.
- Professional qualifications and work history.
- Details of directors, partners, sole traders, and individual business owners.
- Information about an individual's involvement in a particular transaction or legal matter.

*Distinction:* Information about a company is not automatically personal data, but information about an individual working for, managing, or owning that company may be.

### H. Opinions, Allegations and Inferences
- Witness statements and allegations (even if disputed or ultimately found to be incorrect).
- Complaints made against an individual.
- Opinions expressed by colleagues or clients.
- Investigative findings and professional assessments.
- Allegations of misconduct.
- Comments about an individual's credibility or behaviour.
- Predictions or inferences about someone's future conduct.

### I. Inaccurate or Incorrect Information
Information can still constitute personal data even if it is factually incorrect (e.g. an incorrect date of birth, an inaccurate physical description, a mistaken allegation, or incorrect financial information attributed to a person).

---

## 3. Special Category Personal Data — Article 9 UK GDPR

Special category data receives additional protection under **Article 9 UK GDPR**. The tool must identify all eight categories:
1. **Racial or ethnic origin:** Race, ethnicity, ethnic background, or heritage.
2. **Political opinions:** Political beliefs, affiliations, and membership/support of political organisations where this reveals political opinions.
3. **Religious or philosophical beliefs:** Religious affiliation, practices, and philosophical beliefs falling within the legal definition.
4. **Trade union membership:** Membership of a trade union and records of participation in trade union activities.
5. **Genetic data:** DNA information, genetic test results, and other genetic characteristics.
6. **Biometric data:** Fingerprints, facial recognition data, iris scans, and other biometric identifiers processed to uniquely identify an individual.
7. **Health data:** Medical records, diagnoses, physical and mental health conditions, treatment, prescriptions, disability information, hospital/clinical records, and medical history.
8. **Sex life and sexual orientation:** Information about an individual's sexual orientation or sex life.

---

## 4. Criminal Offence Data — Article 10 UK GDPR & DPA 2018

Dealt with separately under **Article 10 UK GDPR** and the **Data Protection Act 2018**:
- Criminal convictions.
- Allegations of criminal offences.
- Suspected criminal activity.
- Arrests and criminal investigations.
- Criminal proceedings.
- Sentencing and related judicial decisions.
- Records of alleged or established offences.

---

## 5. Information That Does Not Normally Constitute Personal Data

The tool must distinguish personal data from information outside the definition:
- **Information about companies:** Company names, registered company numbers, and general corporate information (unless identifying/relating to an individual such as a sole director).
- **Information about public authorities:** General information about government departments, councils, and public bodies.
- **Information about deceased individuals:** Information relating exclusively to someone who has died is not personal data under UK GDPR (though documents discussing a deceased person's estate may still contain personal data of living beneficiaries, family members, or executors).
- **Truly anonymous information:** Information from which an individual cannot be identified, directly or indirectly, using means reasonably likely to be used.
- **General information:** General legal principles, legislation, and publicly available corporate information.

---

## 6. Contextual Identification & Key Definitions

A basic detector may miss personal data that becomes identifiable through context (e.g. `"the only female partner in a particular law firm"`, `"an employee dismissed on 14 March 2025 from a small department"`, `"a witness living in flat 12 who reported an incident"`, `"a patient aged 42 with a rare medical condition in a small town"`, `"the managing director of a named small business"`, `"someone's spouse and two children in a particular legal dispute"`).

Assessment considers whether identification is **reasonably likely** (UK GDPR Recital 26) given surrounding context, unique roles, dates/locations/events, and cross-referenceable details.

### Key Distinctions
- **Redaction:** Removes information from a particular document copy to prevent disclosure.
- **Anonymisation:** Changes information so that individuals are no longer identifiable.
- **Pseudonymisation:** Replaces identifiers, but the individual may still be identifiable using additional information (Article 4(5) UK GDPR — **still personal data**).

---

## 7. Legal and Regulatory Sources

1. **UK GDPR, Article 4(1):** Definition of personal data.
2. **UK GDPR, Article 4(5):** Definition of pseudonymisation.
3. **UK GDPR, Article 9:** Special categories of personal data.
4. **UK GDPR, Article 10:** Personal data relating to criminal convictions and offences.
5. **UK GDPR, Recital 26:** Identifiability and means reasonably likely to be used.
6. **Data Protection Act 2018:** Additional provisions relating to personal data and criminal offence data.
7. **Data (Use and Access) Act 2025:** Subsequent amendments to UK data protection legislation.
8. **Information Commissioner's Office (ICO):** Guidance on personal data, identifiability, anonymisation, and pseudonymisation:
   - [ICO — What is personal data?](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/personal-information-what-is-it/)
   - [ICO — Identifiers and related factors](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/personal-information-what-is-it/what-is-personal-data/what-are-identifiers-and-related-factors/)
   - [ICO — Anonymisation guidance](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/data-sharing/anonymisation/)
   - [Legislation — UK GDPR](https://www.legislation.gov.uk/eur/2016/679/contents)
   - [Legislation — Data Protection Act 2018](https://www.legislation.gov.uk/ukpga/2018/12/contents)
   - [GOV.UK — Data (Use and Access) Act 2025](https://www.gov.uk/guidance/data-use-and-access-act-2025-data-protection-and-privacy-changes)
